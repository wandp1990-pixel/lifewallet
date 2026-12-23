import { getCurrentDisplayMonth } from './monthStart'
import { fail } from './ledger-errors'
import type { Asset, RecurringTransaction } from './types'

export function requireMonthStartDay(value: unknown): asserts value is number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 28) {
    fail('INVALID_DATE', '회계월 시작일은 1일부터 28일 사이의 정수여야 합니다.')
  }
}

export function recurringAssetLabel(template: RecurringTransaction, assets: Asset[]) {
  const name = (id: string) => assets.find(asset => asset.id === id)?.name || '계좌 확인 필요'
  return template.type === 'transfer' || template.type === 'loan_repayment'
    ? `${name(template.from_asset_id)} → ${name(template.to_asset_id)}`
    : name(template.asset_id)
}

export function recurringMonth(date: string, startDay: number) {
  const { year, month } = getCurrentDisplayMonth(startDay, date)
  return `${year}-${String(month).padStart(2, '0')}`
}

export function isRecurringApplied(template: RecurringTransaction, month: string) {
  return !!month && (template.last_applied_month === month || !!template.applied_months?.includes(month))
}
