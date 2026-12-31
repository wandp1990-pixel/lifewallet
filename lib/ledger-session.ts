// How long this page may show the ledger. Once the server refuses the login or a tab
// logs out, drop every copy held here and open the login page.

// ownerApi sends the number of seconds that the login has left.
export const SESSION_EXPIRES_HEADER = 'Ledger-Session-Expires-In'
const SESSION_URL = '/api/session'
// Other tabs get a random mark only. Ledger data stays out of storage.
const ENDED_KEY = 'lw_session_ended'
const ANSWER_TIMEOUT = 10_000
const CHECK_INTERVAL = 30_000

type Browser = Window & typeof globalThis

// A test passes its own windows, so that several tabs can share one storage.
export function createLedgerSession(browser: () => Browser = () => globalThis as Browser) {
  const lifetime = new AbortController()
  const listeners = new Set<() => void>()
  let ended = false
  let confirming = false
  let deadline = Infinity
  let seen: string | null = null
  let timer: ReturnType<typeof setTimeout> | undefined

  function readMark() {
    try { return browser().localStorage.getItem(ENDED_KEY) } catch { return null }
  }

  // globals.css hides the page at once, without waiting for a render.
  function conceal(on: boolean) {
    browser().document.documentElement.toggleAttribute('data-ledger-concealed', on)
  }

  // `refused` means that the login itself is over. A tab that only got no answer closes
  // alone: other tabs may still know a login that lasts.
  function end(refused: boolean) {
    if (ended) return
    ended = true
    clearTimeout(timer)
    lifetime.abort()
    // LedgerSessionGate unmounts the store, the SWR cache and every open form.
    listeners.forEach(listener => listener())
    if (refused) {
      try { browser().localStorage.setItem(ENDED_KEY, crypto.randomUUID()) } catch { /* storage may be disabled */ }
    }
    // Replace the entry, so that Back does not lead to the page that was open.
    browser().location.replace('/login')
  }

  async function request(url: string, init: RequestInit = {}) {
    if (ended) throw new Error('로그인이 필요합니다.')
    // An answer may wait here while the device sleeps, so count from the time of asking.
    const asked = Date.now()
    const response = await browser().fetch(url, { ...init, signal: init.signal ?? lifetime.signal })
    if (response.status === 401 || response.status === 403) end(true)
    // An answer that was under way when the login ended must not bring data back.
    if (ended) throw new Error('로그인이 필요합니다.')
    const seconds = response.headers.get(SESSION_EXPIRES_HEADER)
    if (seconds !== null) {
      deadline = asked + Number(seconds) * 1000
      check()
    }
    return response
  }

  // The owner may have signed in again in another tab, so let the server decide.
  // Without an answer, treat the login as over.
  async function confirmSession() {
    confirming = true
    conceal(true)
    const mark = readMark()
    deadline = Infinity
    try {
      const response = await request(SESSION_URL, { cache: 'no-store', signal: AbortSignal.timeout(ANSWER_TIMEOUT) })
      if (!response.ok) end(false)
    } catch {
      end(false)
    }
    confirming = false
    seen = mark
    if (!ended) check()
  }

  // Timers and storage events do not run in a frozen tab, and the back/forward cache
  // restores the old screen. Look at both conditions before showing it again.
  function check() {
    clearTimeout(timer)
    if (ended || confirming) return
    if (readMark() !== seen || Date.now() >= deadline) return void confirmSession()
    conceal(false)
    // Sleep stops a timer but not the clock, so look again soon after waking up.
    timer = setTimeout(check, Math.min(deadline - Date.now(), CHECK_INTERVAL))
  }

  function watch() {
    const page = browser()
    seen = readMark()
    const hide = () => conceal(true)
    const show = (event: PageTransitionEvent) => {
      if (ended && event.persisted) page.location.replace('/login')
      else check()
    }
    const shown = () => { if (page.document.visibilityState === 'visible') check() }
    const marked = (event: StorageEvent) => { if (event.key === ENDED_KEY) check() }
    page.addEventListener('pagehide', hide)
    page.addEventListener('pageshow', show)
    page.addEventListener('storage', marked)
    page.document.addEventListener('visibilitychange', shown)
    return () => {
      clearTimeout(timer)
      page.removeEventListener('pagehide', hide)
      page.removeEventListener('pageshow', show)
      page.removeEventListener('storage', marked)
      page.document.removeEventListener('visibilitychange', shown)
    }
  }

  // False means that the server may still accept this login. Keep the screen and say
  // so: only the server can remove the login cookie.
  async function logout() {
    try {
      const response = await browser().fetch(SESSION_URL, {
        method: 'DELETE', cache: 'no-store', signal: AbortSignal.timeout(ANSWER_TIMEOUT),
      })
      // 401: an earlier attempt or the time limit has already ended it.
      if (response.ok || response.status === 401) end(true)
    } catch { /* offline or too slow */ }
    return ended
  }

  return {
    fetch: request,
    logout,
    watch,
    reveal: () => conceal(false),
    hasEnded: () => ended,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  }
}

export const ledgerSession = createLedgerSession()
