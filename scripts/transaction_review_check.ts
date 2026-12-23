import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NextRequest } from 'next/server'
import type { Transaction } from '../lib/types'

async function main() {
  const dir = await mkdtemp(join(tmpdir(), 'lifewallet-transaction-review-'))
  process.env.TURSO_DATABASE_URL = 'file:' + join(dir, 'test.db')
  delete process.env.TURSO_AUTH_TOKEN
  process.env.WORK_MCP_TOKEN = 'local-fixture-only-owner-token-with-32-chars'
  const { default: db, initDb } = await import('../lib/db')
  const { POST } = await import('../app/api/transactions/route')
  const { GET, PATCH, DELETE } = await import('../app/api/transactions/[id]/route')
  const request = (method: string, body?: unknown, key?: string) => new NextRequest('http://localhost/api/transactions', {
    method,
    headers: {
      authorization: 'Bearer ' + process.env.WORK_MCP_TOKEN,
      'content-type': 'application/json',
      ...(key && { 'idempotency-key': key }),
    },
    body: JSON.stringify(body),
  })
  const balance = async () => (await db.execute("SELECT balance FROM assets WHERE id='cash'")).rows[0].balance
  try {
    await initDb()
    await db.executeMultiple(`
      INSERT INTO categories (id,type,name) VALUES ('food','expense','Food');
      INSERT INTO assets (id,group_type,name,balance) VALUES ('cash','cash','Cash',1000);
    `)
    const payload = { type: 'expense', date: '2025-01-03', asset_id: 'cash', category_id: 'food', amount: 100 }
    const first = await POST(request('POST', payload))
    assert.equal(first.status, 201)
    const { id } = await first.json()
    const context = { params: Promise.resolve({ id }) }
    const read = async () => (await GET(request('GET'), context)).json()
    const original = await read()
    const change = () => PATCH(request('PATCH', { previous: original, amount: 250 }, 'change'), context)
    assert.equal((await change()).status, 200)
    assert.equal((await change()).status, 200)
    const latest = await read()
    assert.equal(latest.amount, 250)
    for (const invalid of [null, [], {}, { previous: original, amount: 400 }, { previous: latest, amount: -10 }]) {
      assert.equal((await PATCH(request('PATCH', invalid), context)).status, 400)
    }
    assert.equal((await DELETE(request('DELETE', { previous: original }), context)).status, 400)
    assert.deepEqual(await read(), latest)
    assert.equal(await balance(), 750)
    const remove = () => DELETE(request('DELETE', { previous: latest }, 'remove'), context)
    assert.equal((await remove()).status, 200)
    assert.equal((await remove()).status, 200)
    assert.equal((await GET(request('GET'), context)).status, 404)
    assert.equal(await balance(), 1000)

    const legacy = await (await POST(request('POST', payload))).json()
    const legacyContext = { params: Promise.resolve({ id: legacy.id }) }
    assert.equal((await PATCH(request('PATCH', { amount: 10 }), legacyContext)).status, 200)
    assert.equal(await balance(), 990)
    assert.equal((await DELETE(request('DELETE'), legacyContext)).status, 200)
    assert.equal(await balance(), 1000)
    console.log('Transaction stale edits, deletes, retries, balances and legacy calls passed')

    const { callWorkTool } = await import('../lib/work-tools')
    await db.executeMultiple(`
      UPDATE assets SET balance_date='2025-01-03' WHERE id='cash';
      INSERT INTO assets (id,group_type,name,balance,balance_date) VALUES ('bank','bank','Bank',500,'2025-01-03');
    `)
    const target = (tx: Transaction) => ({ params: Promise.resolve({ id: tx.id }) })
    async function posted(response: Response, status = 200): Promise<Transaction> {
      const tx = await response.json()
      assert.equal(response.status, status, JSON.stringify(tx))
      return tx
    }
    const edit = async (previous: Transaction, changes: object, key?: string) =>
      posted(await PATCH(request('PATCH', { previous, ...changes }, key), target(previous)))
    async function check(tx: Transaction, applied: boolean, cash: number) {
      const saved = await posted(await GET(request('GET'), target(tx)))
      assert.deepEqual(saved, tx)
      assert.deepEqual(saved.balance_effects, { [tx.asset_id]: applied })
      assert.equal(await balance(), cash)
    }

    // Explicitly excluded from the checkpoint, so the expense still affects today's balance.
    const excluded = await posted(await POST(request('POST', { ...payload, balance_excluded_asset_ids: ['cash'] })), 201)
    await check(excluded, true, 900)
    const backdate = () => edit(excluded, { date: '2025-01-02', month_start_day: 1 }, 'backdate')
    const earlier = await backdate()
    assert.deepEqual(await backdate(), earlier)
    await check(earlier, true, 900)
    // MCP still asks for per-asset confirmation when moving to another pre-checkpoint date.
    await assert.rejects(callWorkTool('update_transaction', {
      transaction_id: earlier.id, request_id: 'confirm-earlier', changes: { date: '2025-01-01' },
    }), { code: 'BALANCE_CONFIRMATION_REQUIRED' })
    await check(earlier, true, 900)
    const resized = await edit(earlier, { amount: 250 })
    await check(resized, true, 750)
    const onCutoff = await edit(resized, { date: payload.date, amount: 300 })
    await check(onCutoff, true, 700)
    const erase = () => DELETE(request('DELETE', { previous: onCutoff }, 'erase'), target(onCutoff))
    assert.equal((await erase()).status, 200)
    assert.equal((await erase()).status, 200)
    assert.equal(await balance(), 1000)

    // Included expenses stay absorbed until crossing the checkpoint. Changing assets must
    // not carry a cash-specific exclusion over to the new account.
    const included = await posted(await POST(request('POST', { ...payload, balance_included_asset_ids: ['cash'] })), 201)
    const before = await edit(included, { date: '2025-01-01', amount: 200 })
    await check(before, false, 1000)
    const after = await edit(before, { date: '2025-01-04' })
    await check(after, true, 800)
    const back = await edit(after, { date: payload.date })
    await check(back, false, 1000)
    const override = await edit(back, { date: '2025-01-02', balance_excluded_asset_ids: ['cash'] })
    await check(override, true, 800)
    const moved = await edit(override, { asset_id: 'bank', date: '2025-01-01' })
    await check(moved, false, 1000)
    assert.equal((await db.execute("SELECT balance FROM assets WHERE id='bank'")).rows[0].balance, 500)
    const bankBalance = async () => (await db.execute("SELECT balance FROM assets WHERE id='bank'")).rows[0].balance
    const transfer = await posted(await POST(request('POST', {
      type: 'transfer', from_asset_id: 'cash', to_asset_id: 'bank', date: '2025-01-01', amount: 100, fee: 10,
      balance_excluded_asset_ids: ['cash'], balance_included_asset_ids: ['bank'],
    })), 201)
    const corrected = await edit(transfer, { date: payload.date, amount: 120, fee: 20 })
    assert.deepEqual(corrected.balance_effects, { cash: true, bank: false })
    assert.deepEqual([await balance(), await bankBalance()], [860, 500])
    const later = await edit(corrected, { date: '2025-01-04' })
    assert.deepEqual([await balance(), await bankBalance()], [860, 620])
    assert.equal((await DELETE(request('DELETE', { previous: later }), target(later))).status, 200)
    assert.deepEqual([await balance(), await bankBalance()], [1000, 500])

    await db.execute("INSERT INTO assets (id,group_type,name,balance,balance_date) VALUES ('loan','loan','Loan',-200,'2025-01-03')")
    const loanBalance = async () => (await db.execute("SELECT balance FROM assets WHERE id='loan'")).rows[0].balance
    const payment = await posted(await POST(request('POST', {
      type: 'loan_repayment', from_asset_id: 'cash', to_asset_id: 'loan', date: '2025-01-01', amount: 220, fee: 20,
      balance_excluded_asset_ids: ['cash', 'loan'],
    })), 201)
    assert.deepEqual([await balance(), await loanBalance()], [780, 0])
    const tooMuch = await PATCH(request('PATCH', { previous: payment, date: payload.date, amount: 221 }), target(payment))
    assert.equal(tooMuch.status, 400)
    assert.equal((await tooMuch.json()).error_detail.code, 'INVALID_TRANSACTION')
    assert.deepEqual([await balance(), await loanBalance()], [780, 0])
    const reduced = await edit(payment, { date: payload.date, amount: 210 })
    assert.deepEqual(reduced.balance_effects, { cash: true, loan: true })
    assert.deepEqual([await balance(), await loanBalance()], [790, -10])
    console.log('Checkpoint date edits, explicit effects, replays, account changes and MCP confirmation passed')

    // The transaction can be unchanged even though a checkpoint used by the preview has moved.
    await db.executeMultiple(`
      INSERT INTO assets (id,group_type,name,balance,balance_date) VALUES
        ('src','bank','Source',1000,'2025-01-01'),('dst','bank','Destination',500,'2025-01-03');
    `)
    const entry = await posted(await POST(request('POST', { ...payload, asset_id: 'src' })), 201)
    const move = (expected_balance_dates: unknown) => PATCH(request('PATCH', {
      previous: entry, asset_id: 'dst', amount: 125, expected_balance_dates,
    }, 'checkpoint-move'), target(entry))
    const balances = async () => (await db.execute(
      "SELECT balance FROM assets WHERE id IN ('src','dst') ORDER BY id DESC"
    )).rows.map(row => row.balance)
    const writes = async () => (await db.execute(
      'SELECT (SELECT COUNT(*) FROM ledger_requests) AS receipts, (SELECT COUNT(*) FROM ledger_audit) AS audits'
    )).rows[0]
    const initialWrites = await writes()
    async function rejected(dates: unknown, code: string) {
      const res = await move(dates)
      assert.equal(res.status, 400)
      assert.equal((await res.json()).error_detail.code, code)
      assert.deepEqual(await posted(await GET(request('GET'), target(entry))), entry)
      assert.deepEqual(await balances(), [900, 500])
      assert.deepEqual(await writes(), initialWrites)
    }
    const preview = { src: '2025-01-01', dst: '2025-01-03' }
    for (const invalid of [
      null, [], {}, { src: preview.src }, { dst: preview.dst }, { ...preview, cash: '2025-01-03' },
      { ...preview, src: 123 }, { ...preview, dst: null }, { ...preview, dst: '2025-02-29' },
    ]) await rejected(invalid, 'INVALID_INPUT')
    await db.execute("UPDATE assets SET balance_date='2025-01-02' WHERE id='src'")
    await rejected(preview, 'CHECKPOINT_CONFLICT')
    const refreshed = { ...preview, src: '2025-01-02' }
    await db.execute("UPDATE assets SET balance_date='' WHERE id='dst'")
    await rejected(refreshed, 'CHECKPOINT_CONFLICT')
    const current = { ...refreshed, dst: '' }
    const committed = await posted(await move(current))
    assert.deepEqual(committed.balance_effects, { dst: true })
    assert.deepEqual(await balances(), [1000, 375])
    const committedWrites = await writes()
    // A lost success response must be replayed before rechecking either stale snapshot.
    await db.execute("UPDATE assets SET balance_date='2025-01-02' WHERE id='dst'")
    assert.deepEqual(await posted(await move(current)), committed)
    assert.deepEqual(await balances(), [1000, 375])
    assert.deepEqual(await writes(), committedWrites)
    console.log('Checkpoint map validation, stale source/destination rollback and committed retries passed')

    // Resetting a real checkpoint can also absorb the original payment. Only
    // the recalculated flags may be refreshed while keeping the draft.
    await callWorkTool('set_asset_balance', {
      request_id: 'reset-dst', asset_id: 'dst', balance: 375, as_of: payload.date,
    })
    const stale = await PATCH(request('PATCH', {
      previous: committed, expected_balance_dates: { dst: '2025-01-02' }, amount: 130,
    }), target(committed))
    assert.equal(stale.status, 400)
    const detail = (await stale.json()).error_detail
    assert.equal(detail.code, 'CHECKPOINT_CONFLICT')
    assert.deepEqual(detail.details.balance_effects, { dst: false })
    const refreshedEntry = { ...committed, balance_effects: detail.details.balance_effects }
    const updated = await edit(refreshedEntry, { expected_balance_dates: { dst: payload.date }, amount: 130 })
    assert.equal(updated.amount, 130)
    assert.deepEqual(await balances(), [1000, 375])
    const concurrent = await PATCH(request('PATCH', {
      previous: committed, expected_balance_dates: { dst: '' }, note: 'another edit',
    }), target(committed))
    assert.equal((await concurrent.json()).error_detail.code, 'CONFLICT')
    assert.deepEqual(await posted(await GET(request('GET'), target(updated))), updated)
    console.log('Checkpoint flags refreshed without accepting stale transaction fields')
  } finally {
    db.close()
    await rm(dir, { recursive: true, force: true })
  }
}

main().catch(error => { console.error(error); process.exitCode = 1 })
