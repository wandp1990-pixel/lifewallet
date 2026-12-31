// The same steps through the app and through MCP, each on the same synthetic ledger.
// After every step both sides must read the same balances, rows, totals and dates.
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

type Data = Record<string, any>
type Step = [action: 'create' | 'edit' | 'delete', key: string, fields?: Data]

const day = (n: number) => '2026-05-' + String(n).padStart(2, '0')
const period = { from: day(1), to: day(31) }

const steps: Step[] = [
  ['create', 'salary', { type: 'income', date: day(6), amount: 2_800_000, asset_id: 'bank', category_id: 'pay', content: '급여' }],
  ['create', 'lunch', { type: 'expense', date: day(7), amount: 12_000, asset_id: 'card', category_id: 'food', content: '점심' }],
  ['create', 'movie', { type: 'expense', date: day(20), amount: 30_000, asset_id: 'bank', category_id: 'fun', note: '메모' }],
  ['create', 'saving', { type: 'transfer', date: day(15), amount: 100_000, fee: 500, from_asset_id: 'bank', to_asset_id: 'save' }],
  ['create', 'card bill', { type: 'transfer', date: day(31), amount: 212_000, from_asset_id: 'bank', to_asset_id: 'card' }],
  ['create', 'repayment', { type: 'loan_repayment', date: day(21), amount: 108_000, fee: 8_000, from_asset_id: 'bank', to_asset_id: 'loan' }],
  ['create', 'interest only', { type: 'loan_repayment', date: day(22), amount: 9_000, fee: 9_000, from_asset_id: 'bank', to_asset_id: 'loan' }],
  ['create', 'loan draw', { type: 'transfer', date: day(23), amount: 300_000, from_asset_id: 'loan', to_asset_id: 'bank' }],
  // On or before the balance date: not yet in that balance, already in it, and one of each.
  ['create', 'left out', { type: 'expense', date: day(5), amount: 4_000, asset_id: 'bank', category_id: 'food', balance_excluded_asset_ids: ['bank'] }],
  ['create', 'counted', { type: 'expense', date: day(1), amount: 5_000, asset_id: 'bank', category_id: 'food', balance_included_asset_ids: ['bank'] }],
  ['create', 'half counted', { type: 'transfer', date: day(8), amount: 50_000, from_asset_id: 'bank', to_asset_id: 'save', balance_included_asset_ids: ['save'] }],
  ['edit', 'lunch', { amount: 15_000 }],
  ['edit', 'movie', { date: day(28) }],
  ['edit', 'movie', { asset_id: 'cash', amount: 9_000 }],
  ['edit', 'saving', { fee: 0, amount: 120_000 }],
  ['edit', 'repayment', { amount: 210_000, fee: 10_000 }],
  ['edit', 'left out', { amount: 6_000 }],
  ['edit', 'half counted', { amount: 60_000 }],
  ['edit', 'movie', { type: 'income', category_id: 'pay' }],
  ['edit', 'movie', { type: 'transfer', from_asset_id: 'cash', to_asset_id: 'save', fee: 300 }],
  ['edit', 'movie', { type: 'loan_repayment', from_asset_id: 'bank', to_asset_id: 'loan', fee: 1_000 }],
  ['edit', 'movie', { type: 'expense', asset_id: 'card', category_id: 'fun' }],
  ['delete', 'half counted'], ['delete', 'left out'], ['delete', 'counted'], ['delete', 'interest only'],
  ['delete', 'loan draw'], ['delete', 'card bill'], ['delete', 'lunch'], ['delete', 'salary'],
]
// Worked out by hand. The first is after the last new entry, the second is what remains
// at the end: the changed saving, repayment and movie.
const unused = { hidden: 77_777, later: 700_000 }
const expected: Record<string, Data> = {
  'after create half counted': {
    ...unused, cash: 10_000, save: 500_000 + 100_000, card: -200_000 - 12_000 + 212_000,
    loan: -5_000_000 + 100_000 - 300_000,
    bank: 3_000_000 + 2_800_000 - 30_000 - 100_500 - 212_000 - 108_000 - 9_000 + 300_000 - 4_000 - 50_000,
  },
  'after delete salary': {
    ...unused, cash: 10_000, save: 500_000 + 120_000, card: -200_000 - 9_000,
    loan: -5_000_000 + 200_000, bank: 3_000_000 - 120_000 - 210_000,
  },
}

async function main() {
  const directory = await mkdtemp(join(tmpdir(), 'lifewallet-parity-'))
  // Set these BEFORE importing db or any route. Never load .env.local.
  process.env.TURSO_DATABASE_URL = 'file:' + join(directory, 'test.db')
  delete process.env.TURSO_AUTH_TOKEN
  process.env.WORK_MCP_TOKEN = 'local-fixture-only-owner-token-with-32-chars'
  const { default: db, initDb } = await import('../lib/db')
  const { workTools, isWriteTool } = await import('../lib/work-tools')
  const { transactionFields } = await import('../components/transaction/transactionFields')
  const { NextRequest } = await import('next/server')
  const { POST } = await import('../app/api/mcp/route')
  const transactions = await import('../app/api/transactions/route')
  const transaction = await import('../app/api/transactions/[id]/route')
  const { GET: readAssets } = await import('../app/api/assets/route')
  const { GET: readSummary } = await import('../app/api/summary/route')
  const { GET: readReport } = await import('../app/api/report/route')
  const request = (path: string, method = 'GET', body?: unknown) => new NextRequest('https://test.example' + path, {
    method, body: body === undefined ? undefined : JSON.stringify(body),
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + process.env.WORK_MCP_TOKEN },
  })
  let sequence = 0
  const mcp = async (name: string, args: Data): Promise<Data> => {
    const response = await POST(request('/api/mcp', 'POST', {
      jsonrpc: '2.0', id: ++sequence, method: 'tools/call', params: { name, arguments: args },
    }))
    return (await response.json()).result.structuredContent
  }
  const answer = async (response: Response) => {
    const body = await response.json()
    assert.ok(response.ok, JSON.stringify(body))
    return body
  }
  const save = async (name: string, args: Data) => {
    const result = await mcp(name, { request_id: 'step-' + ++sequence, ...args })
    assert.ok(!result.error, name + ' ' + JSON.stringify(result))
    return result
  }

  async function reset() {
    const { rows } = await db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
    for (const { name } of rows) await db.execute(`DELETE FROM "${name}"`)
    await db.execute(`INSERT INTO assets (id,group_type,name,balance,balance_date,visible,ord,start_date) VALUES
      ('bank','bank','통장',3000000,'${day(5)}',1,1,''),('save','savings','저축',500000,'${day(10)}',1,2,''),
      ('cash','cash','현금',10000,'${day(5)}',1,3,''),('card','card','카드',-200000,'${day(5)}',1,4,''),
      ('loan','loan','대출',-5000000,'${day(5)}',1,5,''),('hidden','bank','집계 제외',77777,'${day(5)}',0,6,''),
      ('later','savings','다음 달 적금',700000,'${day(5)}',1,7,'2026-06-10')`)
    await db.execute(`INSERT INTO categories (id,type,name) VALUES
      ('pay','income','급여'),('food','expense','식비'),('fun','expense','여가')`)
    // Just outside the month. The later one is in today's balance, not in the month-end balance.
    await db.execute(`INSERT INTO transactions (id,date,type,amount,asset_id,category_id,created_at) VALUES
      ('before','2026-04-30','expense',1111,'bank','food','2026-04-30T00:00:00.000Z'),
      ('after','2026-06-01','expense',2222,'bank','food','2026-06-01T00:00:00.000Z')`)
  }

  const app = {
    create: async (fields: Data) => (await answer(await transactions.POST(request('/api/transactions', 'POST', fields)))).id,
    async edit(id: string, changes: Data) {
      const params = { params: Promise.resolve({ id }) }
      const current = await answer(await transaction.GET(request('/api/transactions/' + id), params))
      // The form sends every field and empties those that the chosen type does not use.
      const next = { ...current, ...(changes.type && { category_id: '', fee: 0 }), ...changes }
      const body = { ...transactionFields(next as Parameters<typeof transactionFields>[0]), date: next.date, content: next.content, note: next.note }
      await answer(await transaction.PATCH(request('/api/transactions/' + id, 'PATCH', body), params))
    },
    delete: async (id: string) => {
      await answer(await transaction.DELETE(request('/api/transactions/' + id, 'DELETE'), { params: Promise.resolve({ id }) }))
    },
  }
  const tools = {
    async create({ type, ...fields }: Data) {
      if (type === 'transfer') return (await save('record_transfer', fields)).transaction.id
      if (type !== 'loan_repayment') return (await save('record_transaction', { type, ...fields })).transaction.id
      const { amount, fee, to_asset_id, ...rest } = fields
      return (await save('record_loan_repayment', {
        ...rest, principal_amount: amount - fee, interest_amount: fee, loan_id: to_asset_id,
      })).transaction.id
    },
    edit: (id: string, changes: Data) => save('update_transaction', { transaction_id: id, changes }),
    delete: (id: string) => save('delete_transaction', { transaction_id: id }),
  }

  async function run(client: typeof app | typeof tools) {
    await reset()
    const ids = new Map<string, string>()
    const results: Data[] = []
    for (const [action, key, fields = {}] of steps) {
      if (action === 'create') ids.set(await client.create(fields), key)
      else {
        const id = [...ids].find(([, name]) => name === key)![0]
        if (action === 'edit') await client.edit(id, fields)
        else await client.delete(id)
      }
      const rows = (list: Data[]) => list.map(({ id, created_at, category_name, asset_name, ...row }) => ({ key: ids.get(id), ...row }))
      const balances = (list: Data[]) => Object.fromEntries(list.map(asset => [asset.id, asset.balance]))
      const at = `after ${action} ${key}`
      const assets = await answer(await readAssets(request('/api/assets')))
      const list = rows(await answer(await transactions.GET(request(`/api/transactions?from=${period.from}&to=${period.to}`))))
      const { summary, categoryAnalysis } = await answer(await readReport(request('/api/report?year=2026&month=5&monthStartDay=1')))
      const ledger = await mcp('query_ledger', { ...period, limit: 100 })
      const overview = await mcp('get_financial_overview', { ...period, as_of: period.to })
      const { totals } = ledger

      assert.deepEqual(balances((await mcp('get_ledger_context', { include_hidden: true })).assets), balances(assets), at)
      const monthEnd = { ...balances(assets), bank: balances(assets).bank + 2_222 }
      assert.deepEqual(balances((await mcp('get_balances', { as_of: period.to })).balances), monthEnd, at)
      assert.deepEqual(rows(ledger.transactions), list, at)
      assert.equal(totals.count, list.length, at)
      assert.deepEqual(await answer(await readSummary(request(`/api/summary?from=${period.from}&to=${period.to}`))),
        { income: totals.income, expense: totals.expense, outflow: totals.outflow }, at)
      assert.deepEqual(
        [summary.income, summary.expense, summary.loanPrincipal, summary.loanInterest, summary.transferFees, summary.outflow],
        [totals.income, totals.expense, totals.loan_principal, totals.loan_interest, totals.transfer_fees, totals.outflow], at)
      // Both leave out hidden accounts and contracts that start after the month.
      assert.deepEqual([summary.totalAssets, summary.totalDebt, summary.netWorth],
        [overview.assets, overview.liabilities, overview.net_worth], at)
      const spent = categoryAnalysis.filter((row: Data) => row.amount).map((row: Data) => [row.categoryId, row.amount])
      assert.deepEqual(Object.fromEntries(overview.by_category.map((row: Data) => [row.category_id, row.expense])), Object.fromEntries(spent), at)
      if (expected[at]) assert.deepEqual(balances(assets), expected[at], at)
      results.push({ at, balances: balances(assets), list, totals })
    }
    return results
  }

  try {
    await initDb()
    const [byApp, byMcp] = [await run(app), await run(tools)]
    byApp.forEach((result, i) => assert.deepEqual(byMcp[i], result))
    assert.deepEqual(byApp.filter(({ at }) => expected[at]).map(({ at }) => at), Object.keys(expected))

    // One request, sent twice, changes the ledger once. Another content needs another ID.
    const { transaction: spare } = await save('record_transaction', { type: 'expense', date: day(11), amount: 10, asset_id: 'cash', category_id: 'food' })
    const { transaction: removed } = await save('record_transaction', { type: 'expense', date: day(11), amount: 20, asset_id: 'cash', category_id: 'food' })
    const writes: Record<string, [args: Data, other: Data]> = {
      record_receipt: [{ date: day(12), amount: 100, asset_id: 'cash', category_id: 'food', content: '영수증' }, { amount: 200 }],
      record_transaction: [{ type: 'income', date: day(12), amount: 100, asset_id: 'cash', category_id: 'pay' }, { amount: 200 }],
      update_transaction: [{ transaction_id: spare.id, changes: { amount: 30 } }, { changes: { amount: 40 } }],
      delete_transaction: [{ transaction_id: removed.id }, { transaction_id: spare.id }],
      create_asset: [{ name: '새 통장', group_type: 'bank', balance: 1, balance_date: day(5) }, { balance: 2 }],
      update_asset: [{ asset_id: 'cash', changes: { name: '지갑' } }, { changes: { name: '금고' } }],
      set_asset_balance: [{ asset_id: 'save', balance: 1_000, as_of: day(30) }, { balance: 2_000 }],
      create_loan: [{ name: '새 대출', balance: 1, balance_date: day(5) }, { balance: 2 }],
      update_loan: [{ loan_id: 'loan', changes: { interest_rate: 5 } }, { changes: { interest_rate: 6 } }],
      record_transfer: [{ date: day(12), amount: 100, from_asset_id: 'bank', to_asset_id: 'cash' }, { fee: 1 }],
      record_loan_repayment: [{ date: day(12), principal_amount: 100, interest_amount: 0, from_asset_id: 'bank', loan_id: 'loan' }, { interest_amount: 1 }],
      create_category: [{ type: 'income', name: '용돈' }, { name: '이자' }],
      update_category: [{ category_id: 'food', changes: { name: '식사' } }, { changes: { name: '간식' } }],
    }
    assert.deepEqual(Object.keys(writes).sort(), workTools.map(tool => tool.name).filter(isWriteTool).sort())
    const contents = async () => Promise.all(['assets', 'categories', 'transactions', 'ledger_balance_effects', 'ledger_audit', 'ledger_requests']
      .map(async table => (await db.execute('SELECT * FROM ' + table)).rows))
    for (const [name, [args, other]] of Object.entries(writes)) {
      const first = await mcp(name, { request_id: name, ...args })
      assert.equal(first.duplicate, false, name + JSON.stringify(first))
      const saved = await contents()
      assert.deepEqual(await mcp(name, { request_id: name, ...args }), { ...first, duplicate: true }, name)
      assert.equal((await mcp(name, { request_id: name, ...args, ...other })).error.code, 'IDEMPOTENCY_CONFLICT', name)
      for (const field in args)
        assert.equal((await mcp(name, { request_id: name + field, ...args, [field]: [{}] })).error?.code, 'INVALID_INPUT', name + field)
      assert.deepEqual(await contents(), saved, name)
    }
    // The form shows a field for the interest. Without it MCP asks: all of the amount would count as principal.
    const asked = await mcp('update_transaction', { request_id: 'no interest', transaction_id: spare.id,
      changes: { type: 'loan_repayment', from_asset_id: 'bank', to_asset_id: 'loan' } })
    assert.deepEqual([asked.error.code, asked.error.details.fields], ['MISSING_INFORMATION', ['changes.fee']])
    // record_transaction asks about an entry up to the balance date. The older receipt tool
    // takes it as already in that balance and says so.
    const early = { date: day(5), amount: 700, asset_id: 'cash', category_id: 'food', content: '영수증' }
    assert.equal((await mcp('record_transaction', { request_id: 'early', type: 'expense', ...early })).error.code, 'BALANCE_CONFIRMATION_REQUIRED')
    const { balance_effects: [effect] } = await save('record_receipt', early)
    assert.deepEqual([effect.transaction_in_checkpoint, effect.after], [true, effect.before])
    console.log(`App and MCP agree: ${steps.length} steps with balances, rows, totals and month-end net worth; ${Object.keys(writes).length} write tools repeat safely`)
  } finally {
    db.close()
    await rm(directory, { recursive: true, force: true })
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
