import assert from 'node:assert/strict'
import type { Category } from '../lib/types'
import { getBudgetForMonth, getBudgetPace, getBudgetSummary } from '../lib/budget'
import { getCurrentDisplayMonth, getMonthRange, getWeekRanges } from '../lib/monthStart'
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
assert.equal(getBudgetPace(summary.totalBudget, summary.trackedExpense, 2026, 1, 1).spendPct, 125)
assert.equal(getBudgetForMonth(budgets, 'food', 2026, 3), 0)
assert.equal(getBudgetForMonth(budgets, 'excluded', 2028, 1), 500)
assert.equal(getBudgetForMonth(budgets, 'excluded', 2028, 2), 0)
console.log('Budget carryover, exclusions and overspend checks passed')
