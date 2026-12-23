import { getCurrentDisplayMonth } from './monthStart'
import type { RecurringTransaction } from './types'

export function recurringMonth(date: string, startDay: number) {
  const { year, month } = getCurrentDisplayMonth(startDay, date)
  return `${year}-${String(month).padStart(2, '0')}`
}

export function isRecurringApplied(template: RecurringTransaction, month: string) {
  return !!month && (template.last_applied_month === month || !!template.applied_months?.includes(month))
}
