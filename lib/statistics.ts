import { categoryColor } from './colors'
import { getMonthRange, getWeekRanges } from './monthStart'
import type { Category, Transaction } from './types'

export type StatType = 'expense' | 'income'
export type ContentPeriod = 'month' | 'week' | 'year'
type Period = ReturnType<typeof getMonthRange>

export function statisticsPeriod(year: number, month: number, startDay: number, annual: boolean): Period {
  if (!annual) return getMonthRange(year, month, startDay)
  return {
    from: getMonthRange(year, 1, startDay).from,
    to: getMonthRange(year, 12, startDay).to,
  }
}

export function categoryTotals(
  transactions: Pick<Transaction, 'type' | 'category_id' | 'amount'>[],
  categoryIds: ReadonlySet<string>,
  type: StatType,
) {
  const sums = new Map<string, { amount: number; count: number }>()
  for (const tx of transactions) {
    if (tx.type !== type) continue
    const id = categoryIds.has(tx.category_id) ? tx.category_id : ''
    const entry = sums.get(id) ?? { amount: 0, count: 0 }
    entry.amount += tx.amount
    entry.count++
    sums.set(id, entry)
  }
  return sums
}

export function categoryBreakdown(
  transactions: Pick<Transaction, 'type' | 'category_id' | 'amount'>[],
  categories: Pick<Category, 'id' | 'name' | 'icon'>[],
  type: StatType,
) {
  const lookup = new Map(categories.map(cat => [cat.id, cat]))
  const sums = categoryTotals(transactions, new Set(lookup.keys()), type)
  const total = [...sums.values()].reduce((sum, value) => sum + value.amount, 0)
  const rows = Array.from(sums, ([id, { amount }]) => ({
    id,
    name: lookup.get(id)?.name ?? '미분류',
    icon: lookup.get(id)?.icon || 'box',
    amount,
    pct: total ? amount / total * 100 : 0,
    color: categoryColor(id),
  })).sort((a, b) => b.amount - a.amount)
  return { total, rows }
}

export function contentBreakdown(
  transactions: Pick<Transaction, 'type' | 'date' | 'amount' | 'content'>[],
  type: StatType, period: ContentPeriod, { from, to }: Period,
) {
  const weeks = period === 'week' ? getWeekRanges(from, to) : []
  const groups = new Map<string, { label: string; total: number; count: number }>()
  const shortDate = (date: string) => date.slice(5).replace('-', '.')
  weeks.forEach((week, index) => {
    groups.set(week.from, {
      label: `${index + 1}주차 · ${shortDate(week.from)} ~ ${shortDate(week.to)}`,
      total: 0, count: 0,
    })
  })
  let count = 0
  let total = 0
  for (const tx of transactions) {
    if (tx.type !== type || tx.date < from || tx.date > to) continue
    const key = period === 'week'
      ? weeks.find(w => tx.date >= w.from && tx.date <= w.to)!.from
      : tx.content.trim().normalize('NFC')
    const group = groups.get(key) ?? { label: key || '(내용 없음)', count: 0, total: 0 }
    group.count++
    group.total += tx.amount
    groups.set(key, group)
    count++
    total += tx.amount
  }
  const rows = count ? [...groups.values()] : []
  if (period !== 'week') rows.sort((a, b) => b.total - a.total)
  return { rows, count, total }
}
