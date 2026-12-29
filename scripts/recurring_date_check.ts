import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NextRequest } from 'next/server'
import { getDateInDisplayMonth, getMonthRange } from '../lib/monthStart'
import { recurringMonth } from '../lib/recurring'
import type { Transaction } from '../lib/types'

// A day before the cutoff falls in the following calendar month.
// Clamp a missing 29th, 30th or 31st to the end of that calendar month.
for (const year of [2023, 2024, 2025]) {
  for (let month = 1; month <= 12; month++) {
    for (let start = 1; start <= 28; start++) {
      const { from, to } = getMonthRange(year, month, start)
      for (let day = 1; day <= 31; day++) {
        const date = getDateInDisplayMonth(year, month, day, start)
        const index = day < start ? month : month - 1
        const last = new Date(Date.UTC(year, index + 1, 0)).getUTCDate()
        assert.equal(date, new Date(Date.UTC(year, index, Math.min(day, last))).toISOString().slice(0, 10))
        assert.ok(date >= from && date <= to)
        assert.equal(recurringMonth(date, start), from.slice(0, 7))
      }
    }
  }
}

async function main() {
  const dir = await mkdtemp(join(tmpdir(), 'lifewallet-recurring-date-'))
  process.env.TURSO_DATABASE_URL = `file:${join(dir, 'test.db')}`
  delete process.env.TURSO_AUTH_TOKEN
  process.env.WORK_MCP_TOKEN = 'local-fixture-only-owner-token-with-32-chars'
  const { default: db, initDb } = await import('../lib/db')
  const { ledgerWrite, restoreTransaction } = await import('../lib/ledger-service')
  const { callWorkTool } = await import('../lib/work-tools')
  const { LedgerError } = await import('../lib/ledger-errors')
  const { GET: templates, POST: create } = await import('../app/api/recurring/route')
  const { POST: apply } = await import('../app/api/recurring/[id]/apply/route')
  const { GET: transactions, POST: record } = await import('../app/api/transactions/route')
  const { PATCH, DELETE } = await import('../app/api/transactions/[id]/route')
  const request = (path: string, method = 'GET', body?: object, key?: string) =>
    new NextRequest('http://localhost/api/' + path, {
      method, body: JSON.stringify(body),
      headers: {
        authorization: 'Bearer ' + process.env.WORK_MCP_TOKEN,
        'Content-Type': 'application/json',
        ...(key && { 'Idempotency-Key': key }),
      },
    })
  const context = (id: string) => ({ params: Promise.resolve({ id }) })
  async function json(response: Response, status = 200) {
    const body = await response.json()
    assert.equal(response.status, status, JSON.stringify(body))
    return body
  }
  const patch = (previous: Transaction, date: string, key: string, amount?: number) =>
    PATCH(request(`transactions/${previous.id}`, 'PATCH', { previous, date, month_start_day: 25, amount }, key), context(previous.id))

  try {
    await initDb()
    await db.execute('PRAGMA journal_mode=WAL')
    await db.execute("INSERT INTO assets (id,group_type,name,balance) VALUES ('bank','bank','Bank',1000)")
    await db.execute("INSERT INTO categories (id,type,name) VALUES ('cat','expense','Category')")
    const { id } = await json(await create(request('recurring', 'POST', {
      type: 'expense', amount: 100, day_of_month: 24, content: 'fixture', asset_id: 'bank', category_id: 'cat',
    })), 201)
    const nov = '2024-11', dec = '2024-12', jan = '2025-01'
    const home = async () => json(await apply(request(`recurring/${id}/apply`, 'POST', {
      month: dec, month_start_day: 25, revision: 0,
    }), context(id)), 201)

    // Check both the visible schedule and the complete ledger after each move or rejection.
    async function check(months: string[], entries: [string, string, number][]) {
      const [template] = await json(await templates(request('recurring')))
      assert.equal(template.revision, 0)
      assert.deepEqual((template.applied_months ?? []).sort(), months)
      assert.equal(template.last_applied_month, months.at(-1) ?? '')
      const txs: Transaction[] = await json(await transactions(request('transactions')))
      assert.deepEqual(txs.map(tx => [tx.id, tx.date, tx.amount]), entries)
      const balance = (await db.execute("SELECT balance FROM assets WHERE id='bank'")).rows[0].balance
      assert.equal(balance, 1000 - entries.reduce((sum, [, , amount]) => sum + amount, 0))
    }

    const first: Transaction = (await home()).transaction
    await check([dec], [[first.id, '2025-01-24', 100]])
    const move = () => patch(first, '2025-01-25', 'move')
    const response = await move()
    assert.equal(response.headers.get('X-Recurring-Moved'), '1')
    const moved = await json(response)
    assert.equal(moved.id, first.id)
    assert.equal(moved.date, '2025-01-25')
    assert.deepEqual(await json(await move()), moved)
    await check([jan], [[first.id, '2025-01-25', 100]])

    // February 24 still belongs to January. December is now free even with no explicit request key.
    const same = await patch(moved, '2025-02-24', 'same-period', 150)
    assert.equal(same.headers.has('X-Recurring-Moved'), false)
    const current = await json(same)
    await check([jan], [[first.id, '2025-02-24', 150]])
    const replacement = (await home()).transaction
    assert.notEqual(replacement.id, first.id)
    assert.equal((await home()).transaction.id, replacement.id)
    const december: [string, string, number] = [replacement.id, '2025-01-24', 100]
    const january: [string, string, number] = [first.id, '2025-02-24', 150]
    await check([dec, jan], [january, december])
    const conflict = await json(await patch(current, '2025-01-24', 'occupied', 325), 400)
    assert.equal(conflict.error_detail.code, 'ALREADY_APPLIED')
    await check([dec, jan], [january, december])

    // Deletion and recovery follow the edited fiscal month, leaving the replacement untouched.
    await json(await DELETE(request(`transactions/${first.id}`, 'DELETE', { previous: current }, 'delete-moved'), context(first.id)))
    await check([dec], [december])
    const audit = await db.execute("SELECT id FROM ledger_audit WHERE entity='transaction' AND action='delete' AND request_id='delete-moved'")
    assert.equal(audit.rows.length, 1)
    const auditId = String(audit.rows[0].id)
    await ledgerWrite('operator.restore_transaction', 'restore', { audit_id: auditId },
      tx => restoreTransaction(tx, 'restore', auditId))
    await check([dec, jan], [january, december])

    // Fail the final receipt write, then retry the same backdated edit with its original snapshot.
    const backdate = () => patch(current, '2024-12-24', 'backdate', 250)
    await db.execute("CREATE TRIGGER fail_receipt BEFORE INSERT ON ledger_requests BEGIN SELECT RAISE(ABORT, 'fixture'); END")
    assert.equal((await backdate()).status, 500)
    await db.execute('DROP TRIGGER fail_receipt')
    await check([dec, jan], [january, december])
    const past = await json(await backdate())
    const november: [string, string, number] = [first.id, '2024-12-24', 250]
    await check([nov, dec], [december, november])
    await json(await DELETE(request('transactions', 'DELETE', { previous: past }, 'delete-again'), context(first.id)))
    await assert.rejects(ledgerWrite('operator.restore_transaction', 'too-old', { audit_id: auditId },
      tx => restoreTransaction(tx, 'too-old', auditId)), { code: 'CONFLICT' })
    await check([dec], [december])

    // A manual entry crossing a balance checkpoint must follow the same rules in the app and MCP.
    await db.execute("INSERT INTO assets (id,group_type,name,balance,balance_date) VALUES ('cash','cash','Cash',900,'2025-03-24')")
    const manual = () => record(request('transactions', 'POST', {
      recurring_id: id, month_start_day: 25, date: '2025-03-24', amount: 60,
      type: 'expense', category_id: 'cat', asset_id: 'cash', content: 'manual',
    }, 'manual'))
    const entry = await json(await manual(), 201)
    const update = (key: string, date: string, fields = {}) => callWorkTool('update_transaction', {
      transaction_id: entry.id, request_id: key, changes: { date, ...fields },
    })
    const state = async () => {
      const { rows: [row] } = await db.execute({
        sql: `SELECT t.date,e.month,e.month_start_day,a.balance FROM recurring_entries e
              JOIN transactions t ON t.id=e.transaction_id JOIN assets a ON a.id=t.asset_id
              WHERE t.id=?`,
        args: [entry.id],
      })
      return [row.date, row.month, row.month_start_day, row.balance]
    }
    const before = ['2025-03-24', '2025-02', 25, 900]
    const after = ['2025-03-25', '2025-03', 25, 840]
    assert.deepEqual(await state(), before)
    const forward = await update('forward', '2025-03-25')
    assert.equal(forward.recurring_moved, true)
    assert.deepEqual(await state(), after)
    assert.equal((await json(await manual(), 400)).error_detail.code, 'CONFLICT')
    await assert.rejects(update('confirm', '2025-03-24'), { code: 'BALANCE_CONFIRMATION_REQUIRED' })
    assert.deepEqual(await state(), after)
    await update('included', '2025-03-24', { balance_included_asset_ids: ['cash'] })
    assert.deepEqual(await state(), before)

    // Pre-upgrade links have no cutoff. Never assume the first day on their behalf.
    await db.execute({ sql: 'UPDATE recurring_entries SET month_start_day=NULL WHERE transaction_id=?', args: [entry.id] })
    await assert.rejects(update('legacy', '2025-03-25'), (err: unknown) =>
      err instanceof LedgerError && err.code === 'MISSING_INFORMATION')
    for (const value of [0, 29, 1.5, '25', null]) {
      const invalid = await PATCH(request('transactions', 'PATCH', {
        date: '2025-03-25', month_start_day: value,
      }), context(entry.id))
      assert.equal(invalid.status, 400)
    }
    assert.deepEqual(await state(), ['2025-03-24', '2025-02', null, 900])
    await update('legacy-day', '2025-03-25', { month_start_day: 25 })
    assert.deepEqual(await state(), after)

    // Two existing entries compete for one empty month. Only the winner releases its old month.
    const manualNow = (await json(await transactions(request('transactions')))).find((t: Transaction) => t.id === entry.id)
    assert.ok(manualNow)
    const race = await Promise.all([
      patch(replacement, '2025-04-25', 'race-home'),
      patch(manualNow, '2025-04-25', 'race-manual'),
    ])
    assert.deepEqual(race.map(r => r.status).sort(), [200, 400])
    assert.equal((await json(race.find(r => !r.ok)!, 400)).error_detail.code, 'ALREADY_APPLIED')
    const [final] = await json(await templates(request('recurring')))
    assert.deepEqual(final.applied_months.sort(), [race[0].ok ? '2025-03' : dec, '2025-04'])
    assert.equal(final.last_applied_month, '2025-04')
    assert.deepEqual((await db.execute('SELECT balance FROM assets ORDER BY id')).rows.map(r => r.balance), [900, 840])
    console.log('Recurring date changes, collisions, retries, reapplication, recovery and rollback passed')
  } finally {
    db.close()
    await rm(dir, { recursive: true, force: true })
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
