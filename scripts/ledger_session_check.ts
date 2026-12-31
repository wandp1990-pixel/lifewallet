import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { mock } from 'node:test'
import { createLedgerSession, SESSION_EXPIRES_HEADER } from '../lib/ledger-session'

const HOUR = 3600
const MARK = 'lw_session_ended'
const signedIn = (seconds = HOUR) => new Response(null, { status: 204, headers: { [SESSION_EXPIRES_HEADER]: String(seconds) } })
const refused = (status = 401) => new Response(null, { status })
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve)) }

interface Browser {
  storage: Map<string, string>
  pages: EventTarget[]
  // How the server answers. A test replaces it.
  answer(method: string, path: string): Promise<Response>
}
type Tab = ReturnType<typeof openTab>

const openBrowser = (): Browser => ({ storage: new Map(), pages: [], answer: async () => signedIn() })
const storageEvent = () => Object.assign(new Event('storage'), { key: MARK })

// Tabs of one browser share its storage and login, nothing else.
function openTab(browser: Browser) {
  const requests: string[] = []
  const visited: string[] = []
  const root = new Set<string>()
  const document = Object.assign(new EventTarget(), {
    visibilityState: 'visible',
    documentElement: { toggleAttribute: (name: string, on: boolean) => { if (on) root.add(name); else root.delete(name) } },
  })
  const page = Object.assign(new EventTarget(), {
    document,
    location: { replace: (path: string) => visited.push(path) },
    localStorage: {
      getItem: (key: string) => browser.storage.get(key) ?? null,
      setItem(key: string, value: string) {
        browser.storage.set(key, value)
        for (const other of browser.pages) if (other !== page) other.dispatchEvent(storageEvent())
      },
    },
    fetch(path: string, { method = 'GET', signal }: RequestInit = {}) {
      requests.push(method + ' ' + path)
      return new Promise<Response>((resolve, reject) => {
        signal?.addEventListener('abort', () => reject(signal.reason))
        browser.answer(method, path).then(resolve, reject)
      })
    },
  })
  browser.pages.push(page)
  const session = createLedgerSession(() => page as unknown as Window & typeof globalThis)
  return { page, document, session, requests, visited, concealed: () => root.size > 0, close: session.watch() }
}

function assertOpen(tab: Tab, message: string) {
  assert.deepEqual([tab.session.hasEnded(), tab.concealed(), tab.visited], [false, false, []], message)
}
function assertClosed(tab: Tab, message: string) {
  assert.deepEqual([tab.session.hasEnded(), tab.visited], [true, ['/login']], message)
}

async function checkRefusal() {
  for (const status of [401, 403]) {
    const browser = openBrowser(), tab = openTab(browser)
    let notified = 0
    tab.session.subscribe(() => { notified++ })
    const late: ((answer: Response) => void)[] = []
    browser.answer = async (_, path) => path === '/slow' ? new Promise(resolve => { late.push(resolve) }) : refused(status)
    const slow = assert.rejects(tab.session.fetch('/slow'))
    const own = assert.rejects(tab.session.fetch('/slow', { signal: new AbortController().signal }))
    await assert.rejects(Promise.all([tab.session.fetch('/a'), tab.session.fetch('/b')]))
    await slow
    // A caller with a signal of its own still gets the answer, so it must be refused then.
    late.forEach(answer => answer(signedIn()))
    await own
    assertClosed(tab, `${status} closes the ledger`)
    assert.equal(notified, 1)
    assert.ok(browser.storage.has(MARK), 'Other tabs learn that the login is over')
    const sent = tab.requests.length
    await assert.rejects(tab.session.fetch('/a'))
    assert.equal(tab.requests.length, sent, 'A closed ledger asks for nothing')
  }
  const browser = openBrowser(), tab = openTab(browser)
  browser.answer = async () => refused(503)
  assert.equal((await tab.session.fetch('/a')).status, 503)
  assertOpen(tab, 'A server error is not a refused login')
}

async function checkLogout() {
  const browser = openBrowser(), first = openTab(browser), second = openTab(browser)
  // The server may still accept the login, so nothing may look logged out.
  for (const failure of [async () => refused(503), async () => { throw new Error('offline') }]) {
    browser.answer = failure
    assert.equal(await first.session.logout(), false)
    for (const tab of [first, second]) assertOpen(tab, 'A failed logout keeps the ledger open')
  }
  let loggedIn = true
  browser.answer = async method => {
    if (!loggedIn) return refused()
    if (method === 'DELETE') loggedIn = false
    return signedIn()
  }
  assert.equal(await first.session.logout(), true)
  assert.ok(second.concealed(), 'Other tabs are covered before the server answers')
  await settle()
  for (const tab of [first, second]) assertClosed(tab, 'Logout closes every tab')
  assert.deepEqual([...browser.storage.keys()], [MARK])
  assert.match(browser.storage.get(MARK)!, /^[0-9a-f-]{36}$/, 'Tabs share a random mark, no ledger data')

  // A retry after a lost answer finds the login gone.
  const retry = openBrowser(), tab = openTab(retry)
  retry.answer = async () => refused()
  assert.equal(await tab.session.logout(), true)
  assertClosed(tab, 'An ended login counts as logged out')
}

async function checkOtherTabs() {
  // Another tab logged out and in again: this one stays open.
  const browser = openBrowser(), tab = openTab(browser)
  const mark = (value: string) => {
    browser.storage.set(MARK, value)
    tab.page.dispatchEvent(storageEvent())
  }
  mark('again')
  assert.ok(tab.concealed())
  await settle()
  assertOpen(tab, 'A renewed login keeps the other tabs open')
  assert.deepEqual(tab.requests, ['GET /api/session'])

  // A second logout arrives while the first one is being looked up.
  let release = (_: Response) => {}
  browser.answer = () => new Promise(resolve => { release = resolve })
  mark('third')
  mark('fourth')
  release(signedIn())
  await settle()
  assert.ok(tab.concealed(), 'The newer mark needs an answer of its own')
  release(refused())
  await settle()
  assertClosed(tab, 'The newer logout closes the tab')

  // Without storage a tab still ends on its own.
  const blocked = openBrowser(), alone = openTab(blocked)
  Object.assign(alone.page, { localStorage: { getItem() { throw new Error() }, setItem() { throw new Error() } } })
  blocked.answer = async () => refused()
  await assert.rejects(alone.session.fetch('/a'))
  assertClosed(alone, 'Blocked storage does not keep the ledger open')
}

async function checkTimeLimit() {
  const open = async () => {
    const browser = openBrowser(), tab = openTab(browser)
    await tab.session.fetch('/a')
    return { browser, tab }
  }
  const advance = async (seconds: number) => {
    // The clock moves in steps, as the check runs again and again.
    for (let left = seconds; left > 0; left -= 10) { mock.timers.tick(Math.min(left, 10) * 1000); await settle() }
  }
  {
    const { browser, tab } = await open()
    await advance(HOUR - 1)
    assertOpen(tab, 'The ledger stays open until the limit')
    assert.deepEqual(tab.requests, ['GET /a'], 'Waiting sends no request')
    browser.answer = async () => refused()
    await advance(1)
    assertClosed(tab, 'An idle tab closes at the limit')
  }
  {
    const { tab } = await open()
    await advance(HOUR)
    assertOpen(tab, 'A login renewed in another tab opens a new hour')
    assert.deepEqual(tab.requests, ['GET /a', 'GET /api/session'])
  }
  {
    const { browser, tab } = await open()
    browser.answer = async () => new Response(null, { status: 204 })
    await advance(HOUR)
    assertOpen(tab, 'An answer without a limit is asked for once')
    assert.deepEqual(tab.requests, ['GET /a', 'GET /api/session'])
  }
  {
    const { browser, tab } = await open()
    browser.answer = async () => refused(503)
    await advance(HOUR)
    assertClosed(tab, 'A server error at the limit does not prove the login')
  }
  {
    // No answer is not a logout. A tab that signed in later still knows its own limit.
    const { browser, tab } = await open()
    await advance(HOUR / 2)
    const later = openTab(browser)
    await later.session.fetch('/a')
    browser.answer = async () => { throw new Error('offline') }
    await advance(HOUR / 2)
    assertClosed(tab, 'Without an answer at the limit the ledger closes')
    assertOpen(later, 'The other tab keeps its own limit')
    assert.equal(browser.storage.size, 0)
  }
  {
    // The device sleeps while an answer waits, so the limit counts from the request.
    const browser = openBrowser(), tab = openTab(browser)
    let release = (_: Response) => {}
    browser.answer = () => new Promise(resolve => { release = resolve })
    const asked = tab.session.fetch('/a')
    mock.timers.setTime(Date.now() + HOUR / 2 * 1000)
    release(signedIn())
    await asked
    browser.answer = async () => refused()
    await advance(HOUR / 2)
    assertClosed(tab, 'A late answer does not put off the limit')
  }
  {
    // Asleep: the clock moves on but no timer runs.
    const { browser, tab } = await open()
    browser.answer = async () => { throw new Error('offline') }
    tab.document.visibilityState = 'hidden'
    mock.timers.setTime(Date.now() + 2 * HOUR * 1000)
    tab.document.dispatchEvent(new Event('visibilitychange'))
    assertOpen(tab, 'A hidden tab waits')
    tab.document.visibilityState = 'visible'
    tab.document.dispatchEvent(new Event('visibilitychange'))
    assert.ok(tab.concealed(), 'A woken tab is covered at once')
    await settle()
    assertClosed(tab, 'Without an answer the ledger closes')
  }
  {
    // A server that never answers must not leave a blank page.
    const { browser, tab } = await open()
    const timeout = new AbortController()
    const original = mock.method(AbortSignal, 'timeout', () => timeout.signal)
    browser.answer = () => new Promise(() => {})
    await advance(HOUR)
    assert.ok(tab.concealed() && !tab.session.hasEnded())
    timeout.abort(new Error('timeout'))
    await settle()
    assertClosed(tab, 'A missing answer closes the ledger')
    original.mock.restore()
  }
}

async function checkBack() {
  const browser = openBrowser(), tab = openTab(browser)
  await tab.session.fetch('/a')
  const leave = () => tab.page.dispatchEvent(new Event('pagehide'))
  const back = () => tab.page.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }))
  leave()
  assert.ok(tab.concealed(), 'The browser keeps a covered page')
  back()
  assertOpen(tab, 'Back within the login shows the ledger')
  assert.deepEqual(tab.requests, ['GET /a'])

  leave()
  browser.storage.set(MARK, 'logged out meanwhile')
  browser.answer = async () => refused()
  back()
  assert.ok(tab.concealed(), 'Nothing shows before the server answers')
  await settle()
  assertClosed(tab, 'Back after logout opens the login page')
  leave()
  back()
  assert.deepEqual(tab.visited, ['/login', '/login'], 'A closed page never stays')

  tab.close()
  leave()
  assert.equal(tab.visited.length, 2)
}

// A request outside ledgerSession would miss the end of the login, and a dialog of the
// browser stops the time limit while the ledger stays visible behind it.
async function checkSources() {
  const outside: string[] = []
  for (const folder of ['app', 'components', 'lib']) {
    for (const entry of await readdir(folder, { recursive: true, withFileTypes: true })) {
      if (!/\.tsx?$/.test(entry.name) || entry.name === 'route.ts') continue
      const file = join(entry.parentPath, entry.name)
      if (/(?<![.\w])(window\.)?(fetch|confirm|alert|prompt)\(/.test(await readFile(file, 'utf8'))) outside.push(file)
    }
  }
  assert.deepEqual(outside, [])
}

async function main() {
  // Node ends quietly when a promise never settles. That must not look like a pass.
  process.exitCode = 1
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.UTC(2026, 0, 1) })
  await checkRefusal()
  await checkLogout()
  await checkOtherTabs()
  await checkTimeLimit()
  await checkBack()
  await checkSources()
  process.exitCode = 0
  console.log('Ledger session checks passed')
}

main().catch(error => { console.error(error) })
