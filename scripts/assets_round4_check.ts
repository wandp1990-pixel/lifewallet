import assert from 'node:assert/strict'
import { assetHistory, historyChange } from '../lib/assetHistory'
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
assert.equal(bank.checkpointBalance, -1010)
assert.equal(bank.rows[0].separate, true)
assert.equal(history.checkpointBalance, -1000)
assert.ok(history.rows.every(row => !row.separate))
const card = assetHistory({ id: 'card', balance: -12000, balance_date: '2026-01-02' }, [
  { ...repayment, type: 'expense', amount: 2000, fee: 0, asset_id: 'card', from_asset_id: '', to_asset_id: '' },
])
assert.equal(card.checkpointBalance, -10000)
assert.equal(historyChange(card.rows[0].delta, true), 2000)
assert.equal(historyChange(card.rows[0].delta, false), -2000)
assert.equal(historyChange(1000, true), -1000)
assert.equal(assetHistory({ id: 'card', balance: 0, balance_date: '' }, []).checkpointBalance, null)
console.log('Asset history checks passed')
