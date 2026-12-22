import { fail } from '@/lib/ledger-errors'

export function requireMonthStartDay(value: unknown): asserts value is number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 28) {
    fail('INVALID_DATE', '회계월 시작일은 1일부터 28일 사이의 정수여야 합니다.')
  }
}

export function requireRecurringDay(value: unknown): asserts value is number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 31) {
    fail('INVALID_DATE', '반복 거래 적용일은 1일부터 31일 사이의 정수여야 합니다.')
  }
}
