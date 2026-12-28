import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NextRequest } from 'next/server'
import { categoryBreakdown, contentBreakdown, statisticsPeriod } from '../lib/statistics'
import type { Transaction } from '../lib/types'

async function main() {
  const dir = await mkdtemp(join(tmpdir(), 'lifewallet-statistics-'))
  process.env.TURSO_DATABASE_URL = 'file:' + join(dir, 'test.db')
  delete process.env.TURSO_AUTH_TOKEN
  process.env.WORK_MCP_TOKEN = 'local-fixture-only-owner-token-with-32-chars'
  const { default: db, initDb } = await import('../lib/db')
  const { GET: list } = await import('../app/api/transactions/route')
  const { GET: report } = await import('../app/api/report/route')
  const { ledgerList } = await import('../lib/ledger-list')
  const { GET: summary } = await import('../app/api/summary/route')
  const request = (query: string) => new NextRequest('http://localhost/api/transactions?' + query, {
    headers: { authorization: 'Bearer ' + process.env.WORK_MCP_TOKEN },
  })
  const read = async (query: string): Promise<Transaction[]> => (await list(request(query))).json()
  try {
    await initDb()
    await db.executeMultiple(`
      INSERT INTO categories (id, type, name) VALUES ('food','expense','Food');
      INSERT INTO transactions (id, date, type, category_id, asset_id, amount, content) VALUES
        ('before','2025-12-24','expense','food','a',200,'Outside'),
        ('start','2025-12-25','expense','food','a',100,'Lunch'),
        ('day7','2025-12-31','expense','food','a',50,' Lunch '),
        ('day8','2026-01-01','expense','','b',70,''),
        ('end','2026-01-24','expense','deleted','a',80,'   '),
        ('income','2026-01-04','income','salary','a',1200,'Salary'),
        ('after','2026-01-25','expense','food','a',500,'Outside');
      INSERT INTO transactions (id, date, type, from_asset_id, to_asset_id, amount, fee) VALUES
        ('fee','2025-12-30','transfer','a','b',200,5),
        ('repay','2026-01-01','loan_repayment','b','loan',100,20);
    `)
    const month = statisticsPeriod(2025, 12, 25, false)
    const annual = statisticsPeriod(2025, 12, 25, true)
    assert.deepEqual(annual, { from: '2025-01-25', to: '2026-01-24' })
    const query = 'year=2025&month=12&monthStartDay=25'
    const txs = await read(query)
    assert.deepEqual(txs, await read('from=' + month.from + '&to=' + month.to))
    assert.equal(txs.length, 7)
    assert.deepEqual((await read(query + '&asset_id=a')).map(t => t.id), ['end', 'income', 'day7', 'fee', 'start'])
    assert.deepEqual(await (await summary(request(query))).json(), { income: 1200, expense: 300, outflow: 405 })
    assert.equal((await read('year=2025&month=12')).length, 4)
    assert.equal((await read('')).length, 9)
    for (const invalid of ['from=2025-12-01', 'to=2025-12-31', 'from=2025-02-29&to=2025-03-01',
      'from=2026-01-01&to=2025-12-31', 'year=2025', 'year=2025&month=13', 'monthStartDay=1',
      'year=2024&month=1&monthStartDay=29', 'year=2024&month=1&month=2']) {
      assert.equal((await list(request(invalid))).status, 400)
      assert.equal((await summary(request(invalid))).status, 400)
    }
    const cats = categoryBreakdown(txs, [{ id: 'food', name: 'Food', icon: '' }], 'expense')
    assert.deepEqual(Object.fromEntries(cats.rows.map(row => [row.name, [row.amount, row.pct]])), { Food: [150, 50], 미분류: [150, 50] })
    const weekly = contentBreakdown(txs, 'expense', 'week', month)
    assert.deepEqual(weekly.rows.map(row => [row.count, row.total]), [[2, 150], [1, 70], [0, 0], [0, 0], [1, 80]])
    assert.equal(weekly.total, cats.total)
    assert.equal(weekly.count, 4)
    const monthly = contentBreakdown(txs, 'expense', 'month', month)
    assert.deepEqual(monthly.rows.map(row => row.count), [2, 2])
    assert.equal(contentBreakdown(txs, 'income', 'month', month).total, 1200)
    assert.equal(contentBreakdown(await read(''), 'expense', 'year', annual).total, 500)
    const options = { search: '', assetFilter: '', categoryFilter: '', filter: 'all', sort: 'newest' } as const
    const ledger = ledgerList(txs, [], [], options)
    const byAsset = ledgerList(txs, [], [], { ...options, assetFilter: 'a' })
    const account = await (await summary(request(query + '&asset_id=a'))).json()
    assert.deepEqual(account, { income: 1200, expense: 230, outflow: 235 })
    assert.equal(account.outflow, byAsset.outflow)
    assert.equal((await summary(request(query + '&asset_id='))).status, 400)
    const monthlyReport = async () => (await report(request(query))).json() as Promise<import('../lib/report').MonthlyReport>
    const r = await monthlyReport()
    assert.equal(r.summary.income, ledger.totals.income)
    assert.equal(r.summary.expense, cats.total)
    assert.equal(r.summary.expense, ledger.totals.expense)
    assert.equal(r.summary.outflow, ledger.outflow)
    assert.equal(r.summary.transferFees, 5)
    assert.equal(r.summary.loanRepayment, 100)
    assert.equal(r.summary.loanPrincipal, 80)
    assert.equal(r.summary.loanInterest, 20)
    assert.equal(r.summary.balance, 795)
    assert.equal(r.cashflowTimeline.at(-1)?.cumulative, 795)
    assert.equal(r.annualOutlook[11].actualOutflow, 405)
    assert.deepEqual(r.categoryAnalysis.map(c => [c.name, c.amount, c.count]).sort(), [['Food', 150, 2], ['미분류', 150, 2]])
    await db.execute("UPDATE transactions SET fee=10 WHERE id='fee'")
    const refreshed = await monthlyReport()
    assert.equal(refreshed.summary.outflow, 410)
    assert.equal(refreshed.summary.expense, 300)
    assert.equal(refreshed.cashflowTimeline.at(-1)?.cumulative, 790)
    console.log('Statistics period, category, week, year, fee and asset filters passed')
  } finally {
    db.close()
    await rm(dir, { recursive: true, force: true })
  }
}

main().catch(error => { console.error(error); process.exitCode = 1 })
