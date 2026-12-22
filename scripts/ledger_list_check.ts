import assert from 'node:assert/strict'
import { ledgerList, listDates } from '../lib/ledger-list'
import { getManagedBalances } from '../lib/finance'
import type { Transaction } from '../lib/types'

const assets = [
  { id: 'bank', name: '급여통장', group_type: 'bank' as const, visible: true, balance: -200 },
  { id: 'loan', name: '신용대출', group_type: 'loan' as const, visible: true, balance: -1000 },
  { id: 'cash', name: '현금', group_type: 'cash' as const, visible: false, balance: 2000 },
]
assert.deepEqual(getManagedBalances(assets), { totalAssets: -200, totalDebt: 1000, managedBalance: -1200 })
const categories = [{ id: 'food', name: '식비' }]
const base: Transaction = {
  id: 'coffee', date: '2025-03-02', type: 'expense', content: 'Café', note: '',
  created_at: '09:00', amount: 12500, fee: 0, asset_id: 'bank', category_id: 'food',
  from_asset_id: '', to_asset_id: '',
}
const pair: Transaction = {
  ...base, type: 'transfer', id: 'draw', asset_id: '', category_id: '', from_asset_id: 'loan',
  to_asset_id: 'bank', amount: 50000, fee: 100, content: '대출 실행',
}
const transactions: Transaction[] = [
  base, { ...base, id: 'adjustment', type: 'asset' },
  { ...base, id: 'lunch', date: '2025-03-01', amount: 11000, content: '점심', note: 'ABC' },
  pair, { ...pair, id: 'move', from_asset_id: 'cash', content: '입금', fee: 5 },
  { ...base, id: 'snack', created_at: '11:00', amount: 500, content: '간식' },
]
const options = { search: '', filter: 'all' as const, assetFilter: '', categoryFilter: '', sort: 'newest' as const }
const query = (over: Partial<Parameters<typeof ledgerList>[3]>) =>
  ledgerList(transactions, assets, categories, { ...options, ...over })
assert.equal(query({}).counts.all, 5)
assert.equal(query({ search: '  CAFE\u0301  ' }).filtered[0].id, 'coffee')
assert.equal(query({ search: 'abc' }).filtered[0].id, 'lunch')
assert.equal(query({ search: '１２，５００원' }).totals.expense, 12500)
assert.equal(query({ search: '급여통장' }).counts.all, 5)
assert.equal(query({ search: '식비' }).counts.all, 3)
assert.equal(query({ assetFilter: 'loan' }).counts.loan_received, 1)
assert.equal(query({ filter: 'loan_received' }).outflow, 100)
assert.equal(query({ filter: 'transfer' }).outflow, 5)
assert.equal(query({ assetFilter: 'cash', categoryFilter: 'food' }).counts.all, 0)
const oldest = query({ sort: 'oldest', categoryFilter: 'food' })
assert.deepEqual(oldest.filtered.map(t => t.id), ['lunch', 'coffee', 'snack'])
assert.equal(oldest.outflow, 24000)
assert.equal(oldest.counts.transfer, 0)
assert.deepEqual(listDates(oldest.filtered.map(t => t.date), 'oldest'), ['2025-03-01', '2025-03-02'])
assert.deepEqual(listDates(['2025-03-01','2025-03-02'], 'newest'), ['2025-03-02', '2025-03-01'])
assert.equal(transactions[0].id, 'coffee')
console.log('Managed balances, search, filter totals and date sorting passed')
