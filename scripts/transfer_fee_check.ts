import assert from 'node:assert/strict'
import {
  newTransactionSnapshot, transactionBalanceChanges, transactionDeleteSnapshot, transactionEditSnapshot,
  transactionFields, validateFormTransaction,
} from '../components/transaction/transactionFields'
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
const applied = { ...old, date: '2024-12-31', balance_effects: { source: true, target: true } }
const onCutoff = '2025-01-01'
assert.equal(validateFormTransaction(loan, onCutoff, assets, [], applied), null)
assert.ok(validateFormTransaction({ ...loan, amount: loan.amount + 1 }, onCutoff, assets, [], applied))
const accounts = assets.map(asset => ({ ...asset, name: asset.id }))
const changes = (prior: typeof applied, fields: typeof loan, date = onCutoff) =>
  transactionBalanceChanges(transactionEditSnapshot(prior, fields, accounts)!, fields, date).map(row => row.change)
assert.deepEqual(changes(applied, loan), [0, 0])
assert.deepEqual(changes(applied, { ...loan, amount: 45_000, fee: 1_000 }), [5_000, 4_800])
const absorbed = { ...applied, balance_effects: { source: true, target: false } }
assert.deepEqual(changes(absorbed, loan, '2025-01-02'), [0, -48_800])
assert.deepEqual(changes(applied, loan, applied.date), [])
assert.deepEqual(changes(applied, { ...loan, fee: 2_000 }, applied.date), [0, 800])
const banks = accounts.map(a => ({ ...a, group_type: 'bank' as const, balance_date: onCutoff }))
const paired = { ...absorbed, ...transfer }
const pairEdit = transactionEditSnapshot(paired, transfer, banks)!
assert.deepEqual(transactionBalanceChanges(pairEdit, { ...transfer, fee: 1_000 }, onCutoff)
  .map(row => row.change), [200, 0])
assert.deepEqual(transactionBalanceChanges(pairEdit, transfer, '2025-01-02')
  .map(row => row.change), [0, 50_000])
assert.deepEqual(transactionBalanceChanges(pairEdit, { ...transfer, fee: 1_000 }, paired.date)
  .map(row => row.change), [200, 0])

const expense = transactionFields({ ...input, type: 'expense', asset_id: 'target' })
const previous = { ...old, ...expense, date: onCutoff }
const moved = { ...expense, asset_id: 'source' }
const twoBanks = [{ ...banks[0], balance_date: '' }, banks[1]]
const move = transactionEditSnapshot(previous, moved, twoBanks)!
assert.deepEqual(move.guard.expected_balance_dates, { target: onCutoff, source: '' })
assert.deepEqual(transactionBalanceChanges(move, moved, onCutoff).map(row => row.change), [-50_000, 0])
assert.equal(transactionEditSnapshot(previous, moved, banks.slice(0, 1)), null)
const single = transactionEditSnapshot(previous, expense, twoBanks)!
assert.deepEqual(transactionBalanceChanges(single, { ...expense, category_id: 'other' }, onCutoff), [])
assert.deepEqual(transactionBalanceChanges(single, { ...expense, amount: 25_000 }, onCutoff)
  .map(row => row.change), [0])
const noCutoff = transactionEditSnapshot({ ...previous, ...moved }, moved, twoBanks)!
assert.deepEqual(transactionBalanceChanges(noCutoff, { ...moved, amount: 25_000 }, onCutoff)
  .map(row => row.change), [25_000])
assert.deepEqual(transactionBalanceChanges(noCutoff, { ...moved, type: 'income' }, onCutoff)
  .map(row => row.change), [100_000])
console.log('Repayment edit and balance checkpoint checks passed')

// POST preview decisions are per account. Never assume an undecided entry
// is included, carry a choice across checkpoints, or lose the sign of a debt.
const funded = banks.map(a => ({ ...a, balance: 100_000 }))
const apply = { cutoff: onCutoff, value: 'apply' } as const
const alreadyIncluded = { cutoff: onCutoff, value: 'included' } as const
const dayExpense = { ...expense, amount: 10_000 }
const projected = (draft: ReturnType<typeof newTransactionSnapshot>) =>
  draft?.rows.map(r => [r.change, r.balance])
const undecided = newTransactionSnapshot(dayExpense, onCutoff, funded)!
assert.equal(undecided.guard, null)
assert.deepEqual(projected(undecided), [[null, null]])
assert.deepEqual(projected(newTransactionSnapshot(dayExpense, onCutoff, funded, {
  target: alreadyIncluded,
})), [[0, 100_000]])
assert.deepEqual(projected(newTransactionSnapshot(dayExpense, onCutoff, funded, {
  target: apply,
})), [[-10_000, 90_000]])
const stale = newTransactionSnapshot(dayExpense, onCutoff, funded, {
  target: { ...apply, cutoff: '2025-01-02' },
})
assert.equal(stale?.guard, null)
const laterIncome = newTransactionSnapshot({ ...dayExpense, type: 'income' }, '2025-01-02', funded, {
  target: alreadyIncluded,
})
assert.deepEqual(projected(laterIncome), [[10_000, 110_000]])
assert.deepEqual(laterIncome?.guard, {
  expected_balance_dates: { target: onCutoff }, balance_included_asset_ids: [], balance_excluded_asset_ids: [],
})
assert.equal(newTransactionSnapshot(transfer, onCutoff, funded.slice(1)), null)
assert.equal(newTransactionSnapshot(transfer, onCutoff, funded, { source: apply })?.guard, null)
const split = newTransactionSnapshot(transfer, onCutoff, funded, { source: apply, target: alreadyIncluded })
assert.deepEqual(projected(split), [[-51_200, 48_800], [0, 100_000]])
assert.deepEqual(split?.guard, {
  expected_balance_dates: { source: onCutoff, target: onCutoff },
  balance_included_asset_ids: ['target'], balance_excluded_asset_ids: ['source'],
})
const negative = newTransactionSnapshot(transfer, onCutoff, twoBanks, { target: apply })
assert.deepEqual(projected(negative), [[-51_200, -51_200], [50_000, 50_000]])
const payAccounts = [funded[0], { ...accounts[1], balance: -50_000 }]
const repayment = newTransactionSnapshot(loan, onCutoff, payAccounts, { source: apply, target: apply })
assert.deepEqual(projected(repayment), [[-50_000, 50_000], [-48_800, 1_200]])
const excessive = { ...loan, amount: 60_000 }
assert.equal(newTransactionSnapshot(excessive, onCutoff, payAccounts, { source: apply, target: apply })?.guard, null)
assert.ok(newTransactionSnapshot(excessive, onCutoff, payAccounts, { source: apply, target: alreadyIncluded })?.guard)
console.log('New transaction decisions, stale cutoffs, account previews and loan principal passed')

// Deletion reverses only the stored effect, including on pre-checkpoint dates.
// Keep source and destination in transaction order, regardless of store order.
const reversed = (preview: ReturnType<typeof transactionDeleteSnapshot>) =>
  preview.rows.map(row => [row.change, row.balance, row.included])
const remittance = { ...paired, amount: 100_000, fee: 500 }
const afterTransfer = [{ ...funded[0], balance: -500 }, { ...funded[1], balance: 200_000 }]
const both = { ...remittance, balance_effects: { source: true, target: true } }
const undo = transactionDeleteSnapshot(both, [...afterTransfer].reverse())
assert.deepEqual(reversed(undo), [[100_500, 100_000, false], [-100_000, 100_000, false]])
assert.deepEqual(undo.guard, { previous: both, expected_assets: afterTransfer })
afterTransfer[0].balance = 0
assert.equal(undo.guard?.expected_assets[0].balance, -500)
assert.deepEqual(reversed(transactionDeleteSnapshot(remittance, funded)),
  [[100_500, 200_500, false], [0, 100_000, true]])
assert.deepEqual(reversed(transactionDeleteSnapshot({ ...remittance, balance_effects: undefined }, funded)),
  [[0, 100_000, true], [0, 100_000, true]])
assert.deepEqual(reversed(transactionDeleteSnapshot(applied, payAccounts)),
  [[50_000, 150_000, false], [48_800, 98_800, false]])
assert.deepEqual(reversed(transactionDeleteSnapshot({ ...previous, type: 'income', date: '2025-02-01' }, banks)),
  [[-50_000, -50_000, false]])
assert.equal(transactionDeleteSnapshot(both, funded.slice(1)).guard, null)
assert.equal(transactionDeleteSnapshot({ ...previous, type: 'asset', content: '잔액 조정' }, funded).guard, null)
assert.equal(transactionDeleteSnapshot({ ...previous, date: '2025-02-01' },
  [{ ...banks[1], group_type: 'card', balance: -1 }]).guard, null)
assert.equal(transactionDeleteSnapshot({ ...previous, date: '2025-02-01' },
  [{ ...banks[1], balance: 100_000_000_000_000 }]).guard, null)
console.log('Delete preview, transfer fees, loan principal, checkpoint exclusions and guard limits passed')
