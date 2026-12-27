import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NextRequest } from 'next/server'
import type { Asset, Transaction } from '../lib/types'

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
    const { GET: listAssets } = await import('../app/api/assets/route')
    async function snapshot(...ids: string[]) {
      const assets: Asset[] = await (await listAssets(request('GET'))).json()
      return ids.map(id => {
        const { name, group_type, balance, balance_date } = assets.find(a => a.id === id)!
        return { id, name, group_type, balance, balance_date }
      })
    }
    const erasePreview = (previous: Transaction, expected_assets: unknown, key?: string) =>
      DELETE(request('DELETE', { previous, expected_assets }, key), target(previous))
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
    assert.equal((await erasePreview(later, await snapshot('bank', 'cash'))).status, 200)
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
    assert.equal((await erasePreview(reduced, await snapshot('loan', 'cash'))).status, 200)
    assert.deepEqual([await balance(), await loanBalance()], [1000, -200])
    const restoredLoan = await callWorkTool('get_balances', { as_of: payload.date, asset_id: 'loan' })
    assert.equal(restoredLoan.balances[0].balance, -200)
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

    // New entries require a decision only for accounts on or before the checkpoint.
    const { POST: apply } = await import('../app/api/recurring/[id]/apply/route')
    await db.executeMultiple(`
      INSERT INTO wishlist (id,name) VALUES ('wish','Wish');
      INSERT INTO recurring_transactions (id,type,amount,category_id,asset_id,day_of_month)
        VALUES ('template','expense',50,'food','dst',3),('direct','expense',50,'food','dst',3);
    `)
    const create = (body: object, key: string) => POST(request('POST', body, key))
    const dates = { src: '2025-01-02', dst: payload.date }
    const send = (extra: object = {}) => create({
      type: 'transfer', from_asset_id: 'src', to_asset_id: 'dst', date: dates.src, amount: 100, fee: 10,
      expected_balance_dates: dates, balance_excluded_asset_ids: ['src'], balance_included_asset_ids: ['dst'], ...extra,
    }, 'new-transfer')
    const wish = (dst = dates.dst) => create({
      ...payload, wishlist_id: 'wish', wishlist_revision: 0, asset_id: 'dst',
      expected_balance_dates: { dst }, balance_included_asset_ids: ['dst'],
    }, 'new-wish')
    // A template draft can override the account, in this case to a post-checkpoint one.
    const template = (src = dates.src, extra: object = {}) => create({
      ...payload, recurring_id: 'template', month_start_day: 1, asset_id: 'src',
      expected_balance_dates: { src }, ...extra,
    }, 'new-template')
    const direct = (extra: object = {}) => apply(request('POST', {
      month: '2025-01', expected_balance_dates: { dst: dates.dst }, balance_excluded_asset_ids: ['dst'], ...extra,
    }, 'new-direct'), { params: Promise.resolve({ id: 'direct' }) })
    async function fails(response: Response, code = 'INVALID_INPUT') {
      assert.equal(response.status, 400)
      assert.equal((await response.json()).error_detail.code, code)
    }
    const state = async () => ({
      writes: await writes(), balances: await balances(),
      counts: (await db.execute(`SELECT
        (SELECT COUNT(*) FROM transactions) AS entries,
        (SELECT COUNT(*) FROM recurring_applications) AS applications,
        (SELECT COUNT(*) FROM recurring_entries) AS links,
        (SELECT COUNT(*) FROM recurring_transactions WHERE last_applied_month<>'') AS applied,
        is_done,revision FROM wishlist WHERE id='wish'`)).rows[0],
    })
    const beforeCreate = await state()
    for (const expected_balance_dates of [
      null, [], {}, { src: dates.src }, { ...dates, cash: '' }, { ...dates, dst: '2025-02-29' },
    ]) await fails(await send({ expected_balance_dates }))
    for (const balance_included_asset_ids of [
      null, 'dst', [], ['src'], ['dst','dst'], ['dst','cash'], [1],
    ]) await fails(await send({ balance_included_asset_ids }))
    await fails(await send({ expected_balance_dates: { ...dates, src: '' } }), 'CHECKPOINT_CONFLICT')
    await fails(await wish(''), 'CHECKPOINT_CONFLICT')
    await fails(await template(''), 'CHECKPOINT_CONFLICT')
    await fails(await template(dates.src, { balance_excluded_asset_ids: ['src'] }))
    await fails(await direct({ expected_balance_dates: { dst: '' } }), 'CHECKPOINT_CONFLICT')
    await fails(await direct({ balance_excluded_asset_ids: [] }))
    assert.deepEqual(await state(), beforeCreate)

    const sent = await posted(await send(), 201)
    assert.deepEqual(sent.balance_effects, { src: true, dst: false })
    assert.deepEqual(await balances(), [890, 375])
    const bought = await posted(await wish(), 201)
    assert.deepEqual(bought.balance_effects, { dst: false })
    const draft = await posted(await template(), 201)
    assert.deepEqual(draft.balance_effects, { src: true })
    const applied = await (await direct()).json()
    assert.equal(applied.duplicate, false)
    assert.deepEqual(applied.transaction.balance_effects, { dst: true })
    const afterCreate = await state()
    assert.deepEqual(afterCreate.balances, [790, 325])
    assert.deepEqual({ ...afterCreate.counts }, {
      entries: Number(beforeCreate.counts.entries) + 4, applications: 2, links: 2, applied: 2, is_done: 1, revision: 1,
    })
    await db.execute("UPDATE assets SET balance_date='' WHERE id IN ('src','dst')")
    assert.deepEqual(await posted(await send(), 201), sent)
    assert.deepEqual(await posted(await wish(), 201), bought)
    assert.deepEqual(await posted(await template(), 201), draft)
    assert.deepEqual(await (await direct()).json(), { ...applied, duplicate: true })
    await fails(await direct({ balance_included_asset_ids: ['dst'], balance_excluded_asset_ids: [] }), 'IDEMPOTENCY_CONFLICT')
    await fails(await direct({ expected_balance_dates: { dst: '' } }), 'IDEMPOTENCY_CONFLICT')
    assert.deepEqual(await state(), afterCreate)

    // Replay a direct-apply receipt written with the original (pre-checkpoint) payload shape.
    const { ledgerWrite } = await import('../lib/ledger-service')
    await ledgerWrite('app.apply_recurring', 'legacy-apply', { id: 'direct', month: '2025-01', day: 1 }, async () => applied)
    const oldApply = await apply(request('POST', { month: '2025-01', monthStartDay: '1' }, 'legacy-apply'), {
      params: Promise.resolve({ id: 'direct' }),
    })
    assert.equal(oldApply.status, 201)
    assert.equal((await oldApply.json()).transaction.id, applied.transaction.id)
    const automatic = await posted(await create({ ...payload, asset_id: 'dst', expected_balance_dates: { dst: '' } }, 'auto'), 201)
    assert.deepEqual(automatic.balance_effects, { dst: true })
    assert.deepEqual(await balances(), [790, 225])
    console.log('New entry checkpoint choices, wishlist and recurring rollback, balances and retries passed')

    // A transfer with a fee affected only the source. Guard both accounts, even
    // the one absorbed by the checkpoint, and compare by ID rather than position.
    const [src, dst] = await snapshot('src', 'dst')
    const beforeDelete = await state()
    await fails(await DELETE(request('DELETE', { expected_assets: [src, dst] }), target(sent)))
    for (const invalid of [
      null, {}, [], [src], [dst, dst], [src, dst, dst], [src, { ...dst, id: 'cash' }],
      [src, null], [src, { ...dst, balance: undefined }], [{ ...src, balance_date: '2025-02-29' }, dst],
    ]) await fails(await erasePreview(sent, invalid))
    for (const stale of [
      [{ ...src, balance_date: dates.src }, dst], [src, { ...dst, balance: 999 }],
      [{ ...src, name: 'Before' }, dst], [src, { ...dst, group_type: 'cash' }],
    ]) await fails(await erasePreview(sent, stale), 'DELETE_CONFLICT')
    assert.deepEqual(await state(), beforeDelete)
    assert.deepEqual(await posted(await GET(request('GET'), target(sent))), sent)

    // Reject the receipt after balance reversal, effect cleanup and audit. A retry
    // with the same key must still succeed once, then replay without a second write.
    const eraseSent = () => erasePreview(sent, [src, dst], 'erase-sent')
    await db.execute("CREATE TRIGGER reject_receipt BEFORE INSERT ON ledger_requests BEGIN SELECT RAISE(ABORT, 'fixture'); END")
    assert.equal((await eraseSent()).status, 500)
    await db.execute('DROP TRIGGER reject_receipt')
    assert.deepEqual(await state(), beforeDelete)
    assert.deepEqual(await posted(await GET(request('GET'), target(sent))), sent)
    await db.execute("UPDATE assets SET name='Other' WHERE id='bank'")
    const removed = await (await eraseSent()).json()
    assert.equal(removed.deleted, true)
    assert.equal(removed.duplicate, false)
    const afterDelete = await state()
    assert.deepEqual(afterDelete.balances, [900, 225])
    assert.deepEqual(await (await eraseSent()).json(), { ...removed, duplicate: true })
    assert.equal((await erasePreview(sent, [src, dst])).status, 404)
    assert.deepEqual(await state(), afterDelete)

    // A second tab moved the payment, then an MCP balance reset absorbed it.
    // Neither change can be acknowledged by resending the old confirmation.
    async function conflict(previous: Transaction, expected: unknown) {
      const before = await state()
      const response = await erasePreview(previous, expected)
      assert.equal(response.status, 400)
      const { code, details } = (await response.json()).error_detail
      assert.equal(code, 'DELETE_CONFLICT')
      assert.deepEqual(await state(), before)
      return details
    }
    const shifted = await edit(automatic, { asset_id: 'src', amount: 150 })
    const fresh = await conflict(automatic, [dst])
    assert.deepEqual(fresh, { transaction: shifted, assets: await snapshot('src') })
    assert.deepEqual(await balances(), [750, 325])
    await callWorkTool('set_asset_balance', {
      request_id: 'reset-src', asset_id: 'src', balance: 750, as_of: payload.date,
    })
    const absorbed = await conflict(fresh.transaction, fresh.assets)
    assert.deepEqual(absorbed.transaction, { ...shifted, balance_effects: { src: false } })
    assert.deepEqual(absorbed.assets, await snapshot('src'))
    assert.equal((await erasePreview(absorbed.transaction, absorbed.assets)).status, 200)
    assert.deepEqual(await balances(), [750, 325])

    const missingBank = await snapshot('bank')
    await db.execute("DELETE FROM assets WHERE id='bank'")
    const beforeMissing = await writes()
    assert.equal((await erasePreview(moved, missingBank)).status, 404)
    assert.deepEqual(await posted(await GET(request('GET'), target(moved))), moved)
    assert.deepEqual(await writes(), beforeMissing)
    console.log('Delete preview guards, reconfirmation, checkpoint effects, rollback and replay passed')
  } finally {
    db.close()
    await rm(dir, { recursive: true, force: true })
  }
}

main().catch(error => { console.error(error); process.exitCode = 1 })
