import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NextRequest } from 'next/server'
import type { RecurringTransaction, Transaction } from '../lib/types'

async function main() {
  const dir = await mkdtemp(join(tmpdir(), 'lifewallet-recurring-reapply-'))
  process.env.TURSO_DATABASE_URL = `file:${join(dir, 'test.db')}`
  delete process.env.TURSO_AUTH_TOKEN
  process.env.WORK_MCP_TOKEN = 'local-fixture-only-owner-token-with-32-chars'
  const { default: db, initDb } = await import('../lib/db')
  const { LedgerError } = await import('../lib/ledger-errors')
  const { ledgerWrite, restoreTransaction } = await import('../lib/ledger-service')
  const { GET: templates, POST: createTemplate } = await import('../app/api/recurring/route')
  const { POST: apply } = await import('../app/api/recurring/[id]/apply/route')
  const { GET: transactions, POST: create } = await import('../app/api/transactions/route')
  const { DELETE: remove, PATCH: edit } = await import('../app/api/transactions/[id]/route')
  const { GET: assets } = await import('../app/api/assets/route')
  const request = (path: string, method = 'GET', body?: object, key?: string) => new NextRequest(
    'http://localhost/api/' + path, {
      method, body: JSON.stringify(body),
      headers: {
        authorization: 'Bearer ' + process.env.WORK_MCP_TOKEN,
        'Content-Type': 'application/json',
        ...(key && { 'Idempotency-Key': key }),
      },
    },
  )
  const context = (id: string) => ({ params: Promise.resolve({ id }) })
  async function json(response: Response, status = 200) {
    const data = await response.json()
    assert.equal(response.status, status, JSON.stringify(data))
    return data
  }
  const expense = { type: 'expense', amount: 100, content: 'test', asset_id: 'bank', category_id: 'cat' }
  const template = async (): Promise<string> =>
    (await json(await createTemplate(request('recurring', 'POST', expense)), 201)).id
  const home = (id: string, month: string, key?: string) => apply(
    request(`recurring/${id}/apply`, 'POST', { month, month_start_day: 25 }, key), context(id),
  )
  const manual = (id: string, date: string, key: string) => create(request('transactions', 'POST', {
    ...expense, date, recurring_id: id, month_start_day: 25,
  }, key))
  const erase = (id: string, key: string, body?: object) =>
    remove(request(`transactions/${id}`, 'DELETE', body, key), context(id))
  async function restore(deletionKey: string) {
    const { rows } = await db.execute({
      sql: "SELECT id FROM ledger_audit WHERE entity='transaction' AND action='delete' AND request_id=?",
      args: [deletionKey],
    })
    assert.equal(rows.length, 1)
    const auditId = String(rows[0].id)
    const key = 'restore-' + deletionKey
    return ledgerWrite('operator.restore_transaction', key, { audit_id: auditId },
      tx => restoreTransaction(tx, key, auditId))
  }
  // Inject a storage failure inside the write. The same request must still be usable afterwards.
  async function failWrite(event: 'DELETE ON recurring_applications' | 'INSERT ON transactions', send: () => Promise<Response>) {
    await db.execute(`CREATE TRIGGER fail_write AFTER ${event} BEGIN SELECT RAISE(ABORT, 'fixture'); END`)
    try {
      assert.equal((await send()).ok, false)
    } finally {
      await db.execute('DROP TRIGGER fail_write')
    }
  }

  try {
    await initDb()
    await db.execute('PRAGMA journal_mode=WAL')
    await db.execute("INSERT INTO assets (id,group_type,name,balance) VALUES ('bank','bank','bank',1000)")
    await db.execute("INSERT INTO categories (id,type,name) VALUES ('cat','expense','category')")

    const a = await template()
    const b = await template()
    assert.notEqual(a, b)
    const jan = '2024-01'
    const feb = '2024-02'
    // Both templates and the unrelated expense have the same date, amount, account and description.
    const first = (await json(await home(a, jan), 201)).transaction
    assert.equal(first.date, '2024-02-01')
    const other = (await json(await home(b, jan), 201)).transaction
    const plain = await json(await create(request('transactions', 'POST', { ...expense, date: first.date })), 201)
    const latest = (await json(await home(a, feb, 'home-feb'), 201)).transaction

    async function check(ids: string[], months: string[]) {
      const entries: Transaction[] = await json(await transactions(request('transactions')))
      assert.deepEqual(entries.map(t => t.id).sort(), [plain.id, other.id, ...ids].sort())
      const [bank] = await json(await assets(request('assets')))
      assert.equal(bank.balance, 1000 - entries.length * expense.amount)
      const list: RecurringTransaction[] = await json(await templates(request('recurring')))
      for (const [id, expected] of [[a, months], [b, [jan]]] as const) {
        const item = list.find(r => r.id === id)
        assert.ok(item)
        assert.equal(item.revision, 0)
        assert.deepEqual((item.applied_months ?? []).sort(), expected)
        assert.equal(item.last_applied_month, expected.at(-1) ?? '')
      }
    }

    await check([first.id, latest.id], [jan, feb])
    // A stale preview must leave January claimed, even if the entry itself is unchanged.
    const preview = (balance: number) => ({
      previous: first,
      expected_assets: [{ id: 'bank', name: 'bank', group_type: 'bank', balance_date: '', balance }],
    })
    const stale = await json(await erase(first.id, 'stale-jan', preview(900)), 400)
    assert.equal(stale.error_detail.code, 'DELETE_CONFLICT')
    await check([first.id, latest.id], [jan, feb])
    const deleteJan = () => erase(first.id, 'delete-jan', preview(600))
    await failWrite('DELETE ON recurring_applications', deleteJan)
    await check([first.id, latest.id], [jan, feb])
    assert.equal((await json(await deleteJan())).recurring_released, true)
    await check([latest.id], [feb])
    await failWrite('INSERT ON transactions', () => home(a, jan))
    await check([latest.id], [feb])

    // The home screen sends no key. A fresh application after deletion gets a new transaction.
    const replacement = (await json(await home(a, jan), 201)).transaction
    assert.notEqual(replacement.id, first.id)
    assert.equal((await json(await home(a, jan), 201)).transaction.id, replacement.id)
    assert.equal((await json(await deleteJan())).duplicate, true)
    await assert.rejects(restore('delete-jan'), LedgerError)
    await check([replacement.id, latest.id], [jan, feb])

    // Removing the latest month falls back to January. A late explicit retry must not reinsert February.
    await json(await erase(latest.id, 'delete-feb'))
    await check([replacement.id], [jan])
    assert.ok((await home(a, feb, 'home-feb')).status < 500)
    await check([replacement.id], [jan])
    await restore('delete-feb')
    assert.equal((await manual(a, latest.date, 'after-restore')).status, 400)
    await check([replacement.id, latest.id], [jan, feb])

    // The template form assigns January 24 to the preceding fiscal December.
    const dec = '2023-12'
    const backfill = (key: string) => manual(a, '2024-01-24', key)
    const original = await json(await backfill('manual-original'), 201)
    await check([original.id, replacement.id, latest.id], [dec, jan, feb])
    await json(await erase(original.id, 'delete-dec'))
    assert.ok((await backfill('manual-original')).status < 500)
    await check([replacement.id, latest.id], [jan, feb])
    const next = await json(await backfill('manual-new'), 201)
    assert.notEqual(next.id, original.id)
    await assert.rejects(restore('delete-dec'), LedgerError)
    await check([next.id, replacement.id, latest.id], [dec, jan, feb])

    // The final deletion clears the latest marker; manual recovery must reclaim the original month.
    for (const row of [latest, replacement, next]) await json(await erase(row.id, 'clear-' + row.id))
    await check([], [])
    await restore('clear-' + next.id)
    assert.equal((await home(a, dec, 'after-manual-restore')).status, 400)
    await check([next.id], [dec])
    console.log('Recurring deletion, reapplication, late retries, recovery and rollback passed')

    // Switch cutoffs in both directions without rewriting historical dates.
    const [beforeCutoff] = await json(await assets(request('assets')))
    const c = (await json(await createTemplate(request('recurring', 'POST', { ...expense, day_of_month: 10 })), 201)).id
    const applyMonth = (month: string, day: number, key?: string) =>
      apply(request('recurring', 'POST', { month, month_start_day: day }, key), context(c))
    const checkPeriods = async (day: number, months: string[]) => {
      const list: RecurringTransaction[] = await json(await templates(request('recurring?month_start_day=' + day)))
      const item = list.find(t => t.id === c)!
      assert.deepEqual((item.applied_months ?? []).sort(), months)
      assert.equal(item.last_applied_month, months.at(-1) ?? '')
    }
    const rejected = async (response: Response, code = 'ALREADY_APPLIED') =>
      assert.equal((await json(response, 400)).error_detail.code, code)
    const checkBalance = async (count: number) => {
      const [bank] = await json(await assets(request('assets')))
      assert.equal(bank.balance, beforeCutoff.balance - count * expense.amount)
      const live = await db.execute({
        sql: 'SELECT * FROM recurring_entries e JOIN transactions t ON t.id=e.transaction_id WHERE e.recurring_id=?',
        args: [c],
      })
      assert.equal(live.rows.length, count)
    }
    await rejected(await templates(request('recurring?month_start_day=29')), 'INVALID_DATE')
    await rejected(await applyMonth('0024-02', 1), 'INVALID_DATE')
    const january = (await json(await applyMonth(dec, 25), 201)).transaction
    assert.equal(january.date, '2024-01-10')
    await checkPeriods(25, [dec])
    await checkPeriods(1, [jan])
    await rejected(await applyMonth(jan, 1))
    await rejected(await create(request('transactions', 'POST', {
      ...expense, date: '2024-01-31', recurring_id: c, month_start_day: 1,
    }, 'same-active-period')))
    await checkBalance(1)

    // December is free under day 1, even though the old entry also carried a December label.
    const december = (await json(await applyMonth(dec, 1), 201)).transaction
    assert.equal(december.date, '2023-12-10')
    for (const [day, expected] of [[25, january], [1, december]] as const) {
      const replay = await json(await applyMonth(dec, day), 201)
      assert.equal(replay.duplicate, true)
      assert.equal(replay.transaction.id, expected.id)
    }
    await checkPeriods(1, [dec, jan])
    await checkPeriods(25, ['2023-11', dec])
    await checkBalance(2)
    const move = (date: string, key: string) => edit(request('transactions', 'PATCH', {
      previous: january, date, month_start_day: 1,
    }, key), context(january.id))
    await rejected(await move('2023-12-31', 'occupied-label'))
    await json(await erase(december.id, 'delete-calendar'))
    await checkPeriods(1, [jan])
    await checkPeriods(25, [dec])
    await restore('delete-calendar')
    await checkPeriods(1, [dec, jan])
    await checkBalance(2)
    await json(await move('2024-02-01', 'move-calendar'))
    await checkPeriods(1, [dec, feb])
    await checkPeriods(25, ['2023-11', jan])
    await checkBalance(2)
    await json(await erase(january.id, 'delete-moved'))
    await checkPeriods(1, [dec])
    await checkPeriods(25, ['2023-11'])

    // Two tabs see the same date in different months. A lost response replays the winner only.
    const race = [() => applyMonth(feb, 1, 'tab-calendar'), () => applyMonth(jan, 25, 'tab-offset')]
    const replies = await Promise.all(race.map(send => send()))
    assert.deepEqual(replies.map(r => r.status).sort(), [201, 400])
    await rejected(replies.find(r => !r.ok)!)
    const winner = replies.findIndex(r => r.ok)
    const saved = await json(replies[winner], 201)
    assert.equal(saved.transaction.date, '2024-02-10')
    assert.deepEqual(await json(await race[winner](), 201), { ...saved, duplicate: true })
    await assert.rejects(restore('delete-moved'), { code: 'ALREADY_APPLIED' })
    await checkBalance(2)
    await checkPeriods(1, [dec, feb])
    await checkPeriods(25, ['2023-11', jan])

    // A legacy month marker with no transaction cannot be reassigned by guessing a date.
    await db.execute({ sql: 'INSERT INTO recurring_applications VALUES (?,?)', args: [c, '2023-09'] })
    await checkPeriods(25, ['2023-09', '2023-11', jan])
    await checkPeriods(1, ['2023-09', dec, feb])
    await rejected(await applyMonth('2023-09', 1))
    await checkBalance(2)
    // Without a stored cutoff recovery still must not duplicate the same calendar date.
    await db.execute({ sql: 'UPDATE recurring_entries SET month_start_day=NULL WHERE transaction_id=?', args: [saved.transaction.id] })
    await json(await erase(saved.transaction.id, 'delete-legacy'))
    const otherDay = winner === 0 ? 25 : 1
    const otherMonth = winner === 0 ? jan : feb
    await json(await applyMonth(otherMonth, otherDay), 201)
    await assert.rejects(restore('delete-legacy'), { code: 'ALREADY_APPLIED' })
    await checkBalance(2)

    // Keyless clients can submit distinct periods that happen to share one stored label.
    const parallel = await Promise.all([applyMonth('2024-04', 1), applyMonth('2024-04', 25)])
    const dates = await Promise.all(parallel.map(async response => (await json(response, 201)).transaction.date))
    assert.deepEqual(dates, ['2024-04-10', '2024-05-10'])
    await checkPeriods(1, ['2023-09', dec, feb, '2024-04', '2024-05'])
    await checkBalance(4)
    console.log('Recurring cutoff changes, shared labels, legacy claims and cross-cutoff races passed')
  } finally {
    db.close()
    await rm(dir, { recursive: true, force: true })
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
