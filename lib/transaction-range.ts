import { fail, validDate } from './ledger-errors'
import { getMonthRange } from './monthStart'

// Unfiltered transaction history is allowed only when no period was requested.
export function transactionRange(params: URLSearchParams) {
  for (const key of ['from', 'to', 'year', 'month', 'monthStartDay', 'asset_id']) {
    if (params.getAll(key).length > 1) fail('INVALID_INPUT', '중복된 조회 조건이 있습니다.')
  }
  const from = params.get('from')
  const to = params.get('to')
  if (from !== null || to !== null) {
    if (!validDate(from) || !validDate(to) || from > to)
      fail('INVALID_DATE', '시작일과 종료일을 확인해주세요.')
    return { from, to }
  }
  const year = params.get('year')
  const month = params.get('month')
  const day = params.get('monthStartDay')
  if (year === null && month === null && day === null) return null
  if (!year || !/^[1-9]\d{3}$/.test(year) || !month || !/^(0?[1-9]|1[0-2])$/.test(month))
    fail('INVALID_DATE', '조회 연도와 월을 확인해주세요.')
  if (day !== null && !/^(0?[1-9]|1\d|2[0-8])$/.test(day))
    fail('INVALID_DATE', '월 시작일은 1일부터 28일 사이여야 합니다.')
  return getMonthRange(Number(year), Number(month), Number(day ?? 1))
}
