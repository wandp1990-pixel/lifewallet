import type { RecurringTransaction } from './types'

export function formatAmount(amount: number): string {
  return new Intl.NumberFormat('ko-KR').format(Math.abs(amount))
}

export function formatRecurringSchedule(
  entry: Pick<RecurringTransaction, 'day_of_month' | 'amount' | 'type' | 'fee'>,
  includeAmount = true,
): string {
  const parts = [`매월 ${entry.day_of_month}일`]
  if (includeAmount) parts.push(`${formatAmount(entry.amount)}원`)
  if (entry.fee > 0 && (entry.type === 'transfer' || entry.type === 'loan_repayment')) {
    parts.push(`${entry.type === 'transfer' ? '수수료' : '이자'} ${formatAmount(entry.fee)}원`)
  }
  return parts.join(' · ')
}

export function formatBalance(balance: number): string {
  return (balance < 0 ? '-' : '') + formatAmount(balance)
}

export function formatNetFlow(value: number): string {
  return (value > 0 ? '+' : '') + formatBalance(value) + '원'
}

export function formatDate(date: string): string {
  const value = date?.trim()
  if (!value) return '날짜 없음'

  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? new Date(`${value}T00:00:00`)
    : new Date(value)
  if (Number.isNaN(parsed.getTime())) return value

  return new Intl.DateTimeFormat('ko-KR', { month: 'long', day: 'numeric', weekday: 'short' }).format(parsed)
}

const seoulDate = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit',
})

export function todayStr(now = new Date()): string {
  return seoulDate.format(now)
}

export function generateId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
}

export function cn(...classes: (string | undefined | null | false)[]): string {
  return classes.filter(Boolean).join(' ')
}
