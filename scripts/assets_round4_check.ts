import assert from 'node:assert/strict'
import { assetHistory } from '../lib/assetHistory'
import { formatBalance } from '../lib/utils'
import type { Transaction } from '../lib/types'

const repayment: Transaction = {
  id: 'repay', date: '2026-01-03', type: 'loan_repayment', amount: 110, fee: 10,
  category_id: '', asset_id: '', from_asset_id: 'bank', to_asset_id: 'loan',
  content: '', note: '', created_at: '',
}
const draw: Transaction = {
  ...repayment, id: 'draw', date: '2026-01-04', type: 'transfer', amount: 300, fee: 5,
  from_asset_id: 'loan', to_asset_id: 'bank',
}
// A later draw, including its fee, must not inflate historical remaining debt.
const history = assetHistory({ id: 'loan', balance: -1155, balance_date: '2026-01-02' }, [
  { ...repayment, id: 'last', date: '2026-01-05', amount: 60 },
  draw, repayment,
  { ...repayment, id: 'excluded', balance_effects: { loan: false } },
  { ...repayment, id: 'checkpoint', date: '2026-01-02' },
])
assert.deepEqual(history.rows.map(({ tx, after, delta }) => [tx.id, after, delta]), [
  ['last', -1155, 50], ['draw', -1205, -305], ['repay', -900, 100],
])
assert.equal(history.baseline, -1000)
assert.deepEqual(history.excluded.map(tx => tx.id), ['excluded', 'checkpoint'])

const bank = assetHistory({ id: 'bank', balance: -1010, balance_date: '2026-01-03' }, [
  { ...repayment, balance_effects: { bank: true } },
])
assert.equal(formatBalance(bank.rows[0].after), '-1,010')
assert.equal(bank.baseline, -900)
console.log('Asset history checks passed')
