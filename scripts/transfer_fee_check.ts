import assert from 'node:assert/strict'
import { transactionFields, validateFormTransaction } from '../components/transaction/transactionFields'
import { assetBalanceDelta } from '../lib/finance'

// Hidden inputs from a previous tab must not leak into the submitted transaction.
const input = {
  amount: 50_000, fee: 1_200,
  category_id: 'category', asset_id: 'single',
  from_asset_id: 'source', to_asset_id: 'target',
}
const transfer = transactionFields({ ...input, type: 'transfer' })
assert.equal(transfer.asset_id, '')
assert.equal(transfer.category_id, '')
assert.equal(transfer.fee, 1_200)
assert.equal(assetBalanceDelta(transfer, 'source'), -51_200)
assert.equal(assetBalanceDelta(transfer, 'target'), 50_000)
assert.deepEqual(transactionFields(transfer), transfer)
assert.equal(assetBalanceDelta(transactionFields({ ...transfer, fee: 0 }), 'source'), -50_000)

const loan = transactionFields({ ...input, type: 'loan_repayment' })
assert.equal(assetBalanceDelta(loan, 'source'), -50_000)
assert.equal(assetBalanceDelta(loan, 'target'), 48_800)
for (const type of ['income', 'expense'] as const) {
  const single = transactionFields({ ...input, type })
  assert.equal(single.fee, 0)
  assert.equal(single.from_asset_id, '')
  assert.equal(single.to_asset_id, '')
  assert.equal(single.asset_id, 'single')
  assert.equal(single.category_id, 'category')
}
console.log('Transfer fee checks passed')

const assets = [
  { id: 'source', group_type: 'bank' as const, balance: 0, balance_date: '' },
  { id: 'target', group_type: 'loan' as const, balance: 0, balance_date: '2025-01-01' },
]
const old = { ...loan, id: 'payment', date: '2025-02-01', content: '', note: '', created_at: '' }
assert.equal(validateFormTransaction(loan, old.date, assets, [], old), null)
assert.ok(validateFormTransaction({ ...loan, amount: loan.amount + 1 }, old.date, assets, [], old))
assert.ok(validateFormTransaction(loan, old.date, assets, []))
assert.equal(validateFormTransaction(loan, '2025-01-01', assets, []), null)
const included = { ...old, date: '2025-01-01', balance_effects: { target: false } }
assert.ok(validateFormTransaction(loan, old.date, assets, [], included))
assert.equal(assets[1].balance, 0)
console.log('Repayment edit and balance checkpoint checks passed')
