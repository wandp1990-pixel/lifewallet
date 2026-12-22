import assert from 'node:assert/strict'
import { appendDigit, evaluateAmount } from '../components/transaction/transactionInput'
import { formatWonInput, MAX_WON, parseWonInput } from '../lib/won-input'

const enter = (digits: string) => [...digits].reduce(appendDigit, '')
const plain = (digits: string) => evaluateAmount(enter(digits), null, null)

// A longer amount must not silently save its first nine digits.
assert.equal(plain('1000000000').amount, 1_000_000_000)
assert.equal(plain(String(MAX_WON)).canSave, true)
assert.equal(plain(String(MAX_WON + 1)).canSave, false)
assert.equal(plain(String(MAX_WON) + '0').canSave, false)
assert.equal(plain('0000123').amount, 123)
assert.equal(plain('0').canSave, false)

for (const op of ['+', '-', '*', '/'] as const) {
  assert.equal(evaluateAmount('', 120, op).canSave, false)
}
const divideByZero = evaluateAmount(enter('0'), 120, '/')
assert.equal(divideByZero.canSave, false)
assert.match(divideByZero.error, /0으로/)
assert.equal(evaluateAmount(enter('02'), 120, '/').amount, 60)
assert.equal(evaluateAmount('0', 120, '*').canSave, false)
assert.equal(evaluateAmount('120', 100, '-').canSave, false)
assert.equal(evaluateAmount('999999999', 999999999, '*').canSave, false)
assert.equal(evaluateAmount('1', MAX_WON, '+').canSave, false)

// A fractional preview is not a saveable transaction until the user confirms rounding.
const half = evaluateAmount('2', 101, '/')
assert.equal(half.value, 50.5)
assert.equal(half.amount, 51)
assert.equal(half.canSave, false)
assert.equal(plain(String(half.amount)).canSave, true)
assert.equal(evaluateAmount('2', half.value, '*').amount, 101)

for (const raw of ['-50', '1.5', '1,2', '1e3', '9'.repeat(400)]) {
  assert.equal(parseWonInput(raw), null)
  assert.equal(formatWonInput(raw), raw)
}
assert.equal(parseWonInput('-1,250', true), -1250)
assert.equal(parseWonInput(' -1,250 ', true), -1250)
assert.equal(formatWonInput('-1250', true), '-1,250')
assert.equal(parseWonInput('-', true), null)
assert.equal(parseWonInput('1,20', true), null)
assert.equal(parseWonInput(''), 0)
assert.equal(parseWonInput('1,200'), 1200)
console.log('Transaction keypad, rounding, overflow and fee input checks passed')
