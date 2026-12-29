import type { Budget, Category, Transaction } from './types'
import { DAY_MS, getMonthRange } from './monthStart'
import { todayStr } from './utils'
import { parseWonInput } from './won-input'

// A budget, including an explicit zero, overrides earlier months for up to 24 months.
export const BUDGET_CARRY_MONTHS = 24
function latestBudget(budgets: Budget[], categoryId: string, year: number, month: number, skipCurrent = false) {
  let best: Budget | undefined
  let bestAge = BUDGET_CARRY_MONTHS + 1
  for (const budget of budgets) {
    if (budget.category_id !== categoryId) continue
    const age = (year - budget.year) * 12 + month - budget.month
    if (age < (skipCurrent ? 1 : 0) || age >= bestAge) continue
    if (age === 0) return budget
    best = budget
    bestAge = age
  }
  return best
}

export function getBudgetForMonth(budgets: Budget[], categoryId: string, year: number, month: number): number {
  return latestBudget(budgets, categoryId, year, month)?.amount ?? 0
}

export function getBudgetSummary(
  categories: Category[], budgets: Budget[], transactions: Pick<Transaction, 'type' | 'amount' | 'category_id'>[],
  year: number, month: number,
) {
  const spending = new Map<string, number>()
  for (const tx of transactions) {
    if (tx.type !== 'expense') continue
    spending.set(tx.category_id, (spending.get(tx.category_id) ?? 0) + tx.amount)
  }

  // Use the same categories for the displayed amounts, usage rate and projection.
  const rows = categories
    .filter(cat => cat.type === 'expense' && cat.visible && !cat.budget_excluded)
    .map(cat => {
      const entry = latestBudget(budgets, cat.id, year, month)
      const budget = entry?.amount ?? 0
      const spent = spending.get(cat.id) ?? 0
      const isDirect = entry?.year === year && entry.month === month
      const hasBudget = entry !== undefined
      const over = hasBudget && spent > budget
      const pct = over ? 100 : budget > 0 ? spent / budget * 100 : 0
      return { cat, budget, spent, hasBudget, isDirect, pct, over }
    })
  return {
    rows,
    totalBudget: rows.reduce((sum, row) => sum + row.budget, 0),
    trackedExpense: rows.reduce((sum, row) => sum + row.spent, 0),
  }
}

// A blank field deletes the override. Its resulting amount also depends on earlier months.
export function budgetBaseline(budgets: Budget[], id: string, year: number, month: number) {
  return {
    previous: budgets.find(b => b.year === year && b.month === month && b.category_id === id)?.amount ?? null,
    previousFallback: latestBudget(budgets, id, year, month, true)?.amount ?? null,
  }
}

export interface BudgetDraft {
  value: string
  previous: number | null
  previousFallback?: number | null
}

export interface BudgetChange extends Omit<BudgetDraft, 'value'> {
  category_id: string
  amount: number | null
}

export function matchesBudget(value: string, current: number | null) {
  return value.trim() === '' ? current === null : current !== null && parseWonInput(value) === current
}

export function budgetConflict(draft: BudgetDraft, current: ReturnType<typeof budgetBaseline>) {
  if (current.previous !== draft.previous && !matchesBudget(draft.value, current.previous)) return true
  return (draft.previous === null || !draft.value.trim()) && draft.previousFallback !== undefined &&
    draft.previousFallback !== current.previousFallback
}

export function getBudgetChanges(drafts: ReadonlyMap<string, BudgetDraft>): BudgetChange[] {
  const changes: BudgetChange[] = []
  for (const [category_id, { value, previous, previousFallback }] of drafts) {
    const text = value.trim()
    const amount = text ? parseWonInput(text) : null
    if (text && amount === null)
      throw new Error('예산을 0 이상의 정수로 입력해주세요.')
    if (amount === previous) continue
    const change: BudgetChange = { category_id, previous, amount }
    if ((previous === null || amount === null) && previousFallback !== undefined)
      change.previousFallback = previousFallback
    changes.push(change)
  }
  return changes
}

export function applyBudgetChanges(budgets: Budget[], year: number, month: number, changes: BudgetChange[]) {
  const ids = new Set(changes.map(change => change.category_id))
  const next = budgets.filter(b => b.year !== year || b.month !== month || !ids.has(b.category_id))
  for (const { category_id, amount } of changes) {
    if (amount !== null) next.push({ year, month, category_id, amount })
  }
  return next
}

export function getBudgetPace(
  totalBudget: number, spent: number, year: number, month: number, monthStartDay: number,
  today = todayStr(),
) {
  const { from, to } = getMonthRange(year, month, monthStartDay)
  const start = Date.parse(from)
  const totalDays = (Date.parse(to) - start) / DAY_MS + 1
  const isCurrentPeriod = today >= from && today <= to
  const elapsedDays = isCurrentPeriod
    ? (Date.parse(today) - start) / DAY_MS + 1
    : today > to ? totalDays : 0
  const dayPct = totalDays > 0 ? (elapsedDays / totalDays) * 100 : 0
  const spendPct = totalBudget > 0 ? (spent / totalBudget) * 100 : 0
  const remaining = totalBudget - spent
  const remainingDays = Math.max(totalDays - elapsedDays, 0)
  const projectedSpend = elapsedDays > 0 ? Math.round((spent / elapsedDays) * totalDays) : 0

  return {
    totalDays,
    elapsedDays,
    remainingDays,
    isCurrentPeriod,
    dayPct,
    clampedDayPct: Math.max(4, Math.min(96, dayPct)),
    spendPct,
    remaining,
    projectedSpend,
  }
}
