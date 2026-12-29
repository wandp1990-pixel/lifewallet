import assert from 'node:assert/strict'
import type { Category } from '../lib/types'
import { getBudgetForMonth, getBudgetPace, getBudgetSummary } from '../lib/budget'
import { getCurrentDisplayMonth, getMonthRange, getWeekRanges } from '../lib/monthStart'
import { contentBreakdown, statisticsPeriod } from '../lib/statistics'
import { todayStr } from '../lib/utils'

const midnight = todayStr(new Date('2025-12-31T15:00:00Z'))
assert.equal(midnight, '2026-01-01')
assert.equal(todayStr(new Date('2025-12-31T14:59:59Z')), '2025-12-31')
assert.deepEqual(getCurrentDisplayMonth(25, midnight), { year: 2025, month: 12 })
assert.deepEqual(getCurrentDisplayMonth(25, '2026-01-25'), { year: 2026, month: 1 })

const { from, to } = getMonthRange(2025, 12, 25)
assert.deepEqual(getWeekRanges(from, to), [
  { from: '2025-12-25', to: '2025-12-31' },
  { from: '2026-01-01', to: '2026-01-07' },
  { from: '2026-01-08', to: '2026-01-14' },
  { from: '2026-01-15', to: '2026-01-21' },
  { from: '2026-01-22', to: '2026-01-24' },
])
assert.equal(getWeekRanges('2025-02-01', '2025-02-28').length, 4)
assert.deepEqual(getWeekRanges('2024-02-01', '2024-02-29')[4], { from: '2024-02-29', to: '2024-02-29' })

const pace = (day: string) => getBudgetPace(31000, 1000, 2025, 12, 25, day)
assert.equal(pace('2025-12-24').elapsedDays, 0)
assert.equal(pace(from).projectedSpend, 31000)
assert.equal(pace(from).remaining, 30000)
assert.equal(pace(todayStr(new Date('2025-12-25T14:59:59Z'))).elapsedDays, 1)
assert.equal(pace(midnight).elapsedDays, 8)
assert.equal(pace(to).dayPct, 100)
assert.equal(pace('2026-01-25').remainingDays, 0)
assert.equal(getBudgetPace(0, 0, 2024, 2, 1, '2024-02-29').totalDays, 29)
console.log('Ledger week and budget period checks passed')

const category = (id: string, excluded = false): Category => ({
  id, name: id, type: 'expense', visible: true, budget_excluded: excluded, icon: '', order: 0,
  is_system: false, essentiality: 'wants', default_asset_id: '',
})
const budgets = [
  { year: 2025, month: 12, category_id: 'food', amount: 100 },
  { year: 2026, month: 2, category_id: 'food', amount: 0 },
  { year: 2026, month: 1, category_id: 'excluded', amount: 500 },
]
const summary = getBudgetSummary([category('food'), category('excluded', true)], budgets, [
  { type: 'expense', category_id: 'food', amount: 70 },
  { type: 'expense', category_id: 'food', amount: 55 },
  { type: 'income', category_id: 'food', amount: 50 },
  { type: 'expense', category_id: 'excluded', amount: 500 },
], 2026, 1)
assert.equal(summary.totalBudget, 100)
assert.equal(summary.trackedExpense, 125)
assert.equal(summary.rows[0].isDirect, false)
assert.equal(summary.rows[0].pct, 100)
assert.equal(summary.rows[0].over, true)
const overspend = getBudgetPace(summary.totalBudget, summary.trackedExpense, 2026, 1, 1, '2026-01-31')
assert.equal(overspend.spendPct, 125)
assert.equal(overspend.remaining, -25)
assert.equal(getBudgetForMonth(budgets, 'food', 2026, 3), 0)
assert.equal(getBudgetForMonth(budgets, 'excluded', 2028, 1), 500)
assert.equal(getBudgetForMonth(budgets, 'excluded', 2028, 2), 0)

// Match the fiscal month assigned to each date against the statistics view's inclusive range.
for (const [year, month, dates, days] of [
  [2025, 12, ['2025-12-24', '2025-12-25', '2026-01-01', '2026-01-24', '2026-01-25'], 31],
  [2024, 2, ['2024-02-24', '2024-02-25', '2024-02-29', '2024-03-24', '2024-03-25'], 29],
] as const) {
  const txs = dates.map((date, i) => ({
    date, type: 'expense' as const, category_id: 'food', content: 'food', amount: [200, 20, 30, 50, 300][i],
  }))
  const range = statisticsPeriod(year, month, 25, false)
  const inMonth = txs.filter(tx => {
    const display = getCurrentDisplayMonth(25, tx.date)
    return display.year === year && display.month === month
  })
  assert.deepEqual(inMonth.map(tx => tx.date), dates.slice(1, 4))
  const history = [
    { year, month: month - 1, category_id: 'food', amount: 100 },
    { year: year - 1, month, category_id: 'food', amount: 80 },
    { year: year + 1, month: 1, category_id: 'food', amount: 200 },
  ]
  const exact = getBudgetSummary([category('food')], history, inMonth, year, month)
  assert.equal(exact.totalBudget, 100)
  assert.equal(exact.trackedExpense, contentBreakdown(txs, 'expense', 'month', range).total)
  assert.equal(exact.rows[0].over, false)
  const end = getBudgetPace(exact.totalBudget, exact.trackedExpense, year, month, 25, range.to)
  assert.equal(end.elapsedDays, days)
  assert.equal(end.remaining, 0)
  assert.equal(end.projectedSpend, 100)
}

// A zero limit stops carryover. A category without a limit still counts toward total spending.
const expense = (category_id: string, amount: number) => ({ type: 'expense' as const, category_id, amount })
const categories = [category('food'), category('unset'), category('excluded', true), { ...category('hidden'), visible: false }]
const history = [...budgets, { year: 2026, month: 2, category_id: 'hidden', amount: 300 }]
for (const month of [2, 3]) {
  const zero = getBudgetSummary(categories, history, [
    expense('food', 10), expense('unset', 15), expense('excluded', 20), expense('hidden', 30),
    expense('deleted', 40), expense('', 50), { type: 'transfer', category_id: 'food', amount: 60 },
    { type: 'loan_repayment', category_id: 'food', amount: 70 }, { type: 'income', category_id: 'food', amount: 80 },
  ], 2026, month)
  assert.deepEqual(zero.rows.map(r => [r.cat.id, r.hasBudget, r.isDirect, r.over]), [
    ['food', true, month === 2, true], ['unset', false, false, false],
  ])
  assert.equal(zero.totalBudget, 0)
  assert.equal(zero.trackedExpense, 25)
  assert.equal(getBudgetPace(zero.totalBudget, zero.trackedExpense, 2026, month, 25, '2026-03-01').remaining, -25)
}
assert.equal(getBudgetSummary(categories, history, [], 2028, 2).rows[0].hasBudget, true)
assert.equal(getBudgetSummary(categories, history, [], 2028, 3).rows[0].hasBudget, false)
console.log('Budget carryover, exclusions and overspend checks passed')
