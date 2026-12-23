import db, { initDb, rowToAsset } from '@/lib/db'
import { getMonthRange } from '@/lib/monthStart'
import { buildMonthlyReport } from '@/lib/report'
import type { Budget, Category, RecurringTransaction, SavingsGoal, Transaction, WishlistItem } from '@/lib/types'

import type { reportPeriod } from './period'

function previousMonth(year: number, month: number) {
  return month === 1 ? { year: year - 1, month: 12 } : { year, month: month - 1 }
}

function rowToRecurring(row: Record<string, unknown>): RecurringTransaction {
  return {
    id: row.id as string,
    revision: Number(row.revision),
    type: row.type as RecurringTransaction['type'],
    amount: Number(row.amount ?? 0),
    category_id: row.category_id as string,
    asset_id: row.asset_id as string,
    from_asset_id: row.from_asset_id as string,
    to_asset_id: row.to_asset_id as string,
    content: row.content as string,
    note: row.note as string,
    fee: Number(row.fee ?? 0),
    day_of_month: Number(row.day_of_month ?? 1),
    enabled: Boolean(row.enabled),
    last_applied_month: row.last_applied_month as string,
    created_at: row.created_at as string,
  }
}

export async function loadMonthlyReport({ year, month, monthStartDay }: ReturnType<typeof reportPeriod>) {
  await initDb()
  const currentRange = getMonthRange(year, month, monthStartDay)
  const previous = previousMonth(year, month)
  const previousRange = getMonthRange(previous.year, previous.month, monthStartDay)
  const previousPrevious = previousMonth(previous.year, previous.month)
  const previousPreviousRange = getMonthRange(previousPrevious.year, previousPrevious.month, monthStartDay)
  const annualFrom = getMonthRange(year, 1, monthStartDay).from
  const annualTo = getMonthRange(year, 12, monthStartDay).to

  // 비교 월과 연간 집계에 필요한 거래부터 이후 잔액 복원용 거래까지 한 번만 읽는다.
  const from = annualFrom < previousPreviousRange.from ? annualFrom : previousPreviousRange.from
  const [transactionRows, effects, categoryRows, budgetRows, assetRows, savingRows, wishlistRows, recurringRows] = await db.batch([
    { sql: 'SELECT * FROM transactions WHERE date >= ? ORDER BY date ASC, created_at ASC', args: [from] },
    { sql: `SELECT e.* FROM ledger_balance_effects e JOIN transactions t ON t.id=e.transaction_id
            WHERE t.date >= ? AND e.applied = 0`, args: [currentRange.from] },
    'SELECT id,type,name,icon,ord as "order",visible,is_system,essentiality,budget_excluded FROM categories ORDER BY ord ASC',
    'SELECT * FROM budgets',
    'SELECT * FROM assets ORDER BY ord ASC',
    'SELECT * FROM savings_goals ORDER BY created_at DESC',
    'SELECT * FROM wishlist ORDER BY created_at DESC',
    'SELECT * FROM recurring_transactions ORDER BY day_of_month ASC, created_at ASC',
  ], 'read')

  const transactions = transactionRows.rows as unknown as Transaction[]
  const byId = new Map(transactions.map(tx => [tx.id, tx]))
  for (const effect of effects.rows) {
    const tx = byId.get(String(effect.transaction_id))
    if (tx) (tx.balance_effects ??= {})[String(effect.asset_id)] = false
  }
  const inRange = ({ from, to }: { from: string; to: string }) =>
    transactions.filter(tx => tx.date >= from && tx.date <= to)

  return buildMonthlyReport({
    year, month, monthStartDay,
    transactions: inRange(currentRange),
    previousTransactions: inRange(previousRange),
    previousPreviousTransactions: inRange(previousPreviousRange),
    annualTransactions: inRange({ from: annualFrom, to: annualTo }),
    laterTransactions: transactions.filter(tx => tx.date > currentRange.to),
    categories: categoryRows.rows.map(row => ({
      ...(row as unknown as Category),
      visible: Boolean((row as Record<string, unknown>).visible),
      is_system: Boolean((row as Record<string, unknown>).is_system),
      budget_excluded: Boolean((row as Record<string, unknown>).budget_excluded),
    })),
    budgets: budgetRows.rows as unknown as Budget[],
    assets: assetRows.rows.map(rowToAsset),
    savingsGoals: savingRows.rows as unknown as SavingsGoal[],
    wishlist: wishlistRows.rows.map(row => ({ ...(row as unknown as WishlistItem), is_done: Boolean((row as Record<string, unknown>).is_done) })),
    recurringTransactions: recurringRows.rows.map(rowToRecurring),
  })
}
