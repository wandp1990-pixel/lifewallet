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
  const { DELETE: remove } = await import('../app/api/transactions/[id]/route')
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
  } finally {
    db.close()
    await rm(dir, { recursive: true, force: true })
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
