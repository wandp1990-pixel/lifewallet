import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NextRequest } from 'next/server'
import { assetHistory } from '../lib/assetHistory'
import type { Asset, Transaction } from '../lib/types'
import { MAX_WON } from '../lib/won-input'

async function main() {
  const dir = await mkdtemp(join(tmpdir(), 'lifewallet-asset-edit-'))
  process.env.TURSO_DATABASE_URL = 'file:' + join(dir, 'test.db')
  delete process.env.TURSO_AUTH_TOKEN
  process.env.WORK_MCP_TOKEN = 'local-fixture-only-owner-token-with-32-chars'
  const { default: db, initDb } = await import('../lib/db')
  const { GET, POST } = await import('../app/api/assets/route')
  const { GET: readDetail, PATCH, DELETE } = await import('../app/api/assets/[id]/route')
  const { POST: addTransaction, GET: listTransactions } = await import('../app/api/transactions/route')
  const { callWorkTool } = await import('../lib/work-tools')
  const request = (method: string, body?: unknown, key?: string) => new NextRequest('http://localhost/api/assets', {
    method,
    headers: {
      authorization: 'Bearer ' + process.env.WORK_MCP_TOKEN,
      'content-type': 'application/json',
      ...(key && { 'idempotency-key': key }),
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
  const context = (id: string) => ({ params: Promise.resolve({ id }) })
  const snapshot = async () => Promise.all(['assets', 'transactions', 'ledger_balance_effects', 'ledger_audit', 'ledger_requests']
    .map(async table => (await db.execute('SELECT * FROM ' + table + ' ORDER BY rowid')).rows))

  try {
    await initDb()
    await db.execute("INSERT INTO categories (id,type,name) VALUES ('food','expense','Food')")
    const base = { name: 'Bank', group_type: 'bank', balance_date: '2025-01-01', balance: 1000 }
    const create = () => POST(request('POST', base, 'create'))
    const response = await create()
    assert.equal(response.status, 201)
    const original = await response.json()
    const ctx = context(original.id)
    const read = async () => (await (await GET(request('GET'))).json())[0]
    assert.deepEqual(await read(), original)
    const expense = () => addTransaction(request('POST', {
      type: 'expense', date: '2025-01-02', asset_id: original.id, category_id: 'food', amount: 100,
    }))
    assert.equal((await expense()).status, 201)
    const latest = await read()
    assert.equal(latest.balance, 900)
    assert.deepEqual(await (await create()).json(), latest)
    const before = await snapshot()
    for (const response of [
      await PATCH(request('PATCH', { previous: original, balance: 1200, balance_date: base.balance_date }), ctx),
      await PATCH(request('PATCH', { previous: original, visible: false }), ctx),
      await DELETE(request('DELETE', { previous: original }), ctx),
    ]) {
      assert.equal(response.status, 400)
      assert.equal((await response.json()).error_detail.code, 'CONFLICT')
    }
    for (const invalid of [null, [], '{', { ...base, balance: null }, { ...base, balance_date: false }])
      assert.equal((await POST(request('POST', invalid))).status, 400)
    for (const invalid of [null, [], '{', {}, { previous: latest }, { balance: null }, { balance_date: '' },
      { balance_date: null }, { balance: 1.25 }, { name: 'Invalid', balance_date: '2025-02-29' }])
      assert.equal((await PATCH(request('PATCH', invalid), ctx)).status, 400)
    for (const invalid of [null, [], '{', { previous: null }, { name: 'Bank' }])
      assert.equal((await DELETE(request('DELETE', invalid), ctx)).status, 400)
    assert.deepEqual(await snapshot(), before)

    const save = () => PATCH(request('PATCH', {
      previous: latest, name: 'Updated', balance: -300, balance_date: base.balance_date,
    }, 'save'), ctx)
    const updated = await (await save()).json()
    assert.equal(updated.name, 'Updated')
    assert.equal(updated.balance, -300)
    assert.deepEqual(await (await save()).json(), updated)
    assert.equal((await expense()).status, 201)
    const after = await read()
    assert.equal(after.balance, -400)
    assert.deepEqual(await (await save()).json(), after)
    assert.equal((await db.execute("SELECT COUNT(*) AS n FROM ledger_audit WHERE request_id='save' AND action='set_balance'")).rows[0].n, 1)
    const renamed = await (await PATCH(request('PATCH', { previous: after, name: 'New' }), ctx)).json()
    assert.equal(renamed.balance, after.balance)
    assert.equal((await PATCH(request('PATCH', { previous: after, balance_date: '2025-01-02' }), ctx)).status, 400)
    assert.equal((await DELETE(request('DELETE', { previous: after }), ctx)).status, 400)
    const remove = () => DELETE(request('DELETE', { previous: renamed }, 'remove'), ctx)
    assert.equal((await remove()).status, 200)
    assert.equal((await remove()).status, 200)
    for (const response of [await save(), await readDetail(request('GET'), ctx)]) {
      assert.equal(response.status, 404)
      assert.deepEqual((await response.json()).error_detail.details, { entity: 'assets', id: original.id })
    }
    assert.equal((await create()).status, 404)
    assert.equal(await read(), undefined)

    // 부채의 -0은 브라우저에서 0으로 직렬화되며, 입력은 양의 원금이다.
    const loan = await (await POST(request('POST', { ...base, group_type: 'loan', balance: 0 }))).json()
    const loanChange = await PATCH(request('PATCH', {
      previous: loan, balance: 3000, balance_date: base.balance_date, interest_rate: 3.25,
    }), context(loan.id))
    assert.equal(loanChange.status, 200)
    assert.equal((await loanChange.json()).balance, -3000)
    assert.equal((await PATCH(request('PATCH', { visible: false }), context(loan.id))).status, 200)
    assert.equal((await DELETE(request('DELETE'), context(loan.id))).status, 200)
    console.log('Asset conflicts, failed-write rollback, retries, signed balances and legacy calls passed')

    // Each side can have a different answer before and on the checkpoint.
    const [jan1, jan2, jan3, jan4] = ['2025-01-01', '2025-01-02', '2025-01-03', '2025-01-04']
    const createAccount = async (group_type: string, balance: number): Promise<string> => {
      const result = await POST(request('POST', { name: group_type, group_type, balance, balance_date: jan3 }))
      assert.equal(result.status, 201)
      return (await result.json()).id
    }
    const bank = await createAccount('bank', 5000)
    const debt = await createAccount('loan', 1000)
    const repayment = { from_asset_id: bank, loan_id: debt }
    await callWorkTool('record_loan_repayment', {
      ...repayment, request_id: 'before', date: jan2, principal_amount: 90, interest_amount: 10,
      balance_included_asset_ids: [bank], balance_excluded_asset_ids: [debt],
    })
    await callWorkTool('record_transfer', {
      request_id: 'on', date: jan3, from_asset_id: debt, to_asset_id: bank, amount: 500, fee: 5,
      balance_included_asset_ids: [debt], balance_excluded_asset_ids: [bank],
    })
    await callWorkTool('record_loan_repayment', {
      ...repayment, request_id: 'after', date: jan4, principal_amount: 300, interest_amount: 20,
    })
    const movements = async (): Promise<Transaction[]> => {
      const req = new NextRequest('http://localhost/api/transactions?asset_id=' + debt, { headers: request('GET').headers })
      return (await listTransactions(req)).json()
    }
    const daily = async (asset_id: string) => {
      const balances = []
      for (const as_of of [jan1, jan2, jan3, jan4]) {
        const { balances: [asset] } = await callWorkTool('get_balances', { asset_id, as_of })
        balances.push(asset.balance)
      }
      return balances
    }
    assert.deepEqual(await daily(debt), [null, null, -910, -610])
    assert.deepEqual(await daily(bank), [null, null, 5500, 5180])
    const effects = (rows: Transaction[]) => rows.map(row => [row.balance_effects?.[bank], row.balance_effects?.[debt]])
    const initialRows = await movements()
    assert.deepEqual(effects(initialRows), [[true, true], [true, false], [false, true]])
    const accounts: Asset[] = await (await GET(request('GET'))).json()
    const detail = async () => {
      const response = await readDetail(request('GET'), context(debt))
      assert.equal(response.status, 200)
      assert.equal(response.headers.get('Cache-Control'), 'no-store')
      return response.json()
    }
    assert.deepEqual(await detail(), { asset: accounts.find(a => a.id === debt), transactions: initialRows })
    const loanHistory = assetHistory(accounts.find(a => a.id === debt)!, initialRows)
    assert.equal(loanHistory.baseline, -1000)
    assert.equal(loanHistory.checkpointBalance, -910)

    // A date-only change preserves the current app balance. MCP instead receives
    // the end-of-day amount and adds the subsequent principal exactly once.
    const move = (balance_date: string, balance?: number) =>
      PATCH(request('PATCH', { balance_date, balance }), context(debt))
    const earlier = await (await move(jan1)).json()
    assert.deepEqual(await detail(), { asset: earlier, transactions: await movements() })
    assert.equal(earlier.balance, -610)
    assert.deepEqual(await daily(debt), [-495, -405, -910, -610])
    const history = assetHistory(earlier, await movements())
    assert.equal(history.baseline, -495)
    assert.deepEqual(history.rows.map(row => row.after), [-610, -910, -405])
    const reset = (request_id: string, asset_id: string, as_of: string, balance: number) =>
      callWorkTool('set_asset_balance', { request_id, asset_id, as_of, balance })
    const later = await reset('later', debt, jan3, 900)
    assert.equal(later.asset.balance, -600)
    assert.deepEqual(await daily(debt), [null, null, -900, -600])
    assert.deepEqual(effects(await movements()), [[true, true], [true, false], [false, false]])
    assert.deepEqual(await daily(bank), [null, null, 5500, 5180])

    // The Jan 3 draw hides overpayment on Jan 2. The Jan 4 payment similarly
    // masks a Jan 3 bank overflow. Neither reset can partially mutate the ledger.
    const prior = await snapshot()
    await assert.rejects(reset('overpaid', debt, jan1, 80), { code: 'INVALID_BALANCE' })
    const rejected = await move(jan1, 195)
    assert.equal(rejected.status, 400)
    assert.equal((await rejected.json()).error_detail.code, 'INVALID_BALANCE')
    await assert.rejects(reset('overflow', bank, jan2, MAX_WON - 200), { code: 'INVALID_AMOUNT' })
    assert.deepEqual(await snapshot(), prior)

    // Only day-end balances are known. A draw on the repayment date is valid
    // even if it was recorded after the payment.
    await callWorkTool('record_transfer', {
      request_id: 'same-day', date: jan2, from_asset_id: debt, to_asset_id: bank, amount: 20,
      balance_included_asset_ids: [debt, bank],
    })
    assert.equal((await reset('net', debt, jan1, 80)).asset.balance, -215)
    assert.deepEqual(await daily(debt), [-80, -10, -515, -215])
    console.log('Checkpoint shifts, per-account effects, debt and day-end balance limits passed')
  } finally {
    db.close()
    await rm(dir, { recursive: true, force: true })
  }
}

main().catch(error => { console.error(error); process.exitCode = 1 })
