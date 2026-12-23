import { fail } from '@/lib/ledger-errors'

// Unversioned requests from older tabs are safe only until the first change.
export function templateRevision(value: unknown = 0): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0)
    fail('INVALID_INPUT', '반복 거래의 버전을 확인해주세요.')
  return value
}

export function checkTemplateRevision(current: unknown, expected: number) {
  if (current !== expected)
    fail('CONFLICT', '다른 곳에서 반복 거래가 변경됐습니다. 최신 내용을 확인한 뒤 다시 선택해주세요.')
}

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
