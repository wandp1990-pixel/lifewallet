import type { Budget, Category, Transaction } from './types'
import { DAY_MS, getMonthRange } from './monthStart'
import { todayStr } from './utils'

// A budget, including an explicit zero, overrides earlier months for up to 24 months.
function latestBudget(budgets: Budget[], categoryId: string, year: number, month: number) {
  let best: Budget | undefined
  let bestAge = 25
  for (const budget of budgets) {
    if (budget.category_id !== categoryId) continue
    const age = (year - budget.year) * 12 + month - budget.month
    if (age < 0 || age >= bestAge) continue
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
      const pct = budget > 0 ? Math.min(100, spent / budget * 100) : 0
      return { cat, budget, spent, isDirect, pct, over: budget > 0 && spent > budget }
    })
  return {
    rows,
    totalBudget: rows.reduce((sum, row) => sum + row.budget, 0),
    trackedExpense: rows.reduce((sum, row) => sum + row.spent, 0),
  }
}

export interface BudgetDraft {
  value: string
  previous: number | null
}

export interface BudgetChange {
  category_id: string
  previous: number | null
  amount: number | null
}

export function getBudgetChanges(drafts: ReadonlyMap<string, BudgetDraft>): BudgetChange[] {
  const changes: BudgetChange[] = []
  for (const [category_id, { value, previous }] of drafts) {
    const text = value.trim()
    if (text && !/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(text))
      throw new Error('예산을 0 이상의 정수로 입력해주세요.')
    const amount = text ? Number(text.replace(/,/g, '')) : null
    if (amount !== null && !Number.isSafeInteger(amount)) throw new Error('예산 금액이 너무 큽니다.')
    if (amount !== previous) changes.push({ category_id, previous, amount })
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
