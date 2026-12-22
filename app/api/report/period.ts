import { fail } from '@/lib/ledger-errors'
import { getCurrentDisplayMonth } from '@/lib/monthStart'

function integer(value: unknown, min: number, max: number): number {
  const n = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value
  if (typeof n !== 'number' || !Number.isInteger(n) || n < min || n > max) {
    fail('INVALID_DATE', '보고서 연·월과 회계월 시작일을 확인해 주세요.')
  }
  return n
}

export function reportPeriod(input: unknown, allowCurrent = false) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    fail('INVALID_INPUT', '보고서 요청 형식을 확인해 주세요.')
  }
  const { year, month, monthStartDay = 1 } = input as Record<string, unknown>
  const day = integer(monthStartDay, 1, 28)
  const current = allowCurrent ? getCurrentDisplayMonth(day) : undefined
  return {
    year: integer(year === undefined ? current?.year : year, 1900, 9999),
    month: integer(month === undefined ? current?.month : month, 1, 12),
    monthStartDay: day,
  }
}

export function queryPeriod(request: Request, allowCurrent = false) {
  const params = new URL(request.url).searchParams
  for (const key of ['year', 'month', 'monthStartDay']) {
    if (params.getAll(key).length > 1) fail('INVALID_DATE', '보고서 기간이 중복되었습니다.')
  }
  return reportPeriod(Object.fromEntries(params), allowCurrent)
}
