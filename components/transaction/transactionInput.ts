import { MAX_WON, parseWonInput } from '@/lib/won-input'

export type Op = '+' | '-' | '*' | '/'

export function appendDigit(digits: string, digit: string) {
  // Keep the first out-of-range digit so an overflow never saves the previous amount.
  if (digits.length > String(MAX_WON).length) return digits
  return digits === '0' ? digit : digits + digit
}

export function evaluateAmount(digits: string, acc: number | null, op: Op | null) {
  const operand = parseWonInput(digits)
  const invalid = (error: string) => ({ value: 0, amount: 0, error, canSave: false })
  const rangeError = '금액은 100조 원 이하로 입력해주세요.'
  if (operand === null) return invalid(rangeError)
  const pending = op !== null && digits === ''
  let value = operand
  if (acc !== null && op !== null) {
    if (pending) value = acc
    else if (op === '+') value = acc + operand
    else if (op === '-') value = acc - operand
    else if (op === '*') value = acc * operand
    else {
      if (operand === 0) return invalid('0으로 나눌 수 없습니다.')
      value = acc / operand
    }
  }
  if (!Number.isFinite(value) || Math.abs(value) > MAX_WON) return invalid(rangeError)
  // Keep fractional intermediate values for chained calculations. Only = confirms rounding.
  const amount = Math.max(0, Math.round(value))
  return { value, amount, error: '', canSave: !pending && amount > 0 && amount === value }
}
