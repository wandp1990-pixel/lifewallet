import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { affectedLedgerQuery, isDeletedAsset } from '../lib/ledger-cache'
import { formatNetFlow } from '../lib/utils'
import { createStoreLoader, type StoreState } from '../lib/store-load'

async function main() {
  assert.deepEqual([-1000, 0, 1000].map(formatNetFlow), ['-1,000원', '0원', '+1,000원'])
  const affected = (key: unknown) => affectedLedgerQuery(key, { transactions: true })
  for (const key of ['/api/transactions?from=2025-01-01&to=2025-12-31', '/api/transactions/detail',
    '/api/summary?year=2025&month=1&asset_id=bank', '/api/report?year=2025&month=1', ['asset-history', 'bank', '', 0]]) assert.ok(affected(key))
  for (const key of ['/api/recurring', '/api/report/ai?year=2025&month=1', '/api/memos', undefined, ['other']]) {
    assert.equal(affected(key), false)
  }
  assert.ok(affectedLedgerQuery('/api/recurring', { recurring: true }))
  assert.ok(affectedLedgerQuery('/api/report?year=2025&month=1', {}))
  assert.equal(affectedLedgerQuery('/api/transactions?asset_id=bank', { recurring: true }), false)
  const missing = { code: 'NOT_FOUND', details: { entity: 'assets', id: 'bank' } }
  assert.ok(isDeletedAsset('bank', 404, missing))
  assert.equal(isDeletedAsset('other', 404, missing), false)
  assert.equal(isDeletedAsset('bank', 404), false)
  assert.equal(isDeletedAsset('bank', 503, missing), false)
  assert.equal(isDeletedAsset('bank', 404, { ...missing, details: { entity: 'transactions', id: 'bank' } }), false)
  const deletion = { transactions: true, recurring: true, deletedAssetId: 'bank' }
  assert.equal(affectedLedgerQuery(['asset-history', 'bank'], deletion), false)
  for (const key of [['asset-history', 'other'], '/api/transactions', '/api/recurring']) {
    assert.ok(affectedLedgerQuery(key, deletion))
  }

  const calls: string[] = []
  const state: Partial<StoreState> = {}
  let unavailable = new Set(['/api/budget', '/api/memos'])
  const loader = createStoreLoader(async path => {
    calls.push(path)
    if (unavailable.has(path)) throw new Error('fixture offline')
    return [{ id: path }]
  }, patch => Object.assign(state, patch), 5)

  await loader.refresh()
  assert.equal(state.ready, true)
  assert.deepEqual(state.failedLoads, ['budgets', 'memos'])
  assert.equal(calls.length, 6)
  assert.ok(calls.every(url => !url.startsWith('/api/transactions')))
  unavailable = new Set()
  await delay(15)
  assert.deepEqual(calls.slice(6), ['/api/budget', '/api/memos'])
  assert.deepEqual(state.failedLoads, [])
  const previous = state.memos
  unavailable.add('/api/memos')
  await loader.refresh()
  assert.equal(state.memos, previous)
  assert.deepEqual(state.failedLoads, ['memos'])
  unavailable.clear()
  const count = calls.length
  await loader.refresh()
  await delay(15)
  assert.deepEqual(calls.slice(count), ['/api/memos'])
  assert.deepEqual(state.failedLoads, [])
  const beforeGoalRefresh = calls.length
  await loader.refreshSavingsGoals()
  await loader.refreshWishlist()
  assert.deepEqual(calls.slice(beforeGoalRefresh), ['/api/assets', '/api/savings', '/api/wishlist'])
  loader.dispose()

  // A tab update must fetch both budget inputs, even while unrelated data is offline.
  const reads: ((rows: unknown[]) => void)[] = []
  const budgetState: Partial<StoreState> = {}
  const budgetLoader = createStoreLoader(path => {
    assert.ok(path === '/api/categories' || path === '/api/budget')
    return new Promise(resolve => reads.push(resolve))
  }, patch => Object.assign(budgetState, patch))
  const older = budgetLoader.refreshBudgets()
  const newer = budgetLoader.refreshBudgets()
  reads[2]([{ id: 'food' }])
  reads[3]([{ amount: 200 }])
  assert.equal((await newer)?.budgets[0].amount, 200)
  reads[0]([])
  reads[1]([{ amount: 100 }])
  assert.equal(await older, null)
  assert.equal(budgetState.budgets?.[0].amount, 200)
  assert.equal(budgetState.categories?.[0].id, 'food')
  budgetLoader.dispose()

  const partial = createStoreLoader(async path => {
    if (path === '/api/budget' || path === '/api/memos') throw new Error('offline')
    return []
  }, patch => Object.assign(budgetState, patch))
  await partial.refresh()
  assert.equal(await partial.refreshBudgets(), null)
  assert.equal(budgetState.budgets?.[0].amount, 200)
  assert.deepEqual(budgetState.failedLoads, ['budgets', 'memos'])
  partial.dispose()

  // A late edit response must not restore the link after the account is deleted.
  const linkedReads: ((rows: unknown[]) => void)[] = []
  const linkedState: Partial<StoreState> = {}
  const linked = createStoreLoader(() => new Promise(resolve => linkedReads.push(resolve)), patch => Object.assign(linkedState, patch))
  const edit = linked.refreshSavingsGoals()
  const detach = linked.refreshSavingsGoals()
  linkedReads[2]([])
  linkedReads[3]([{ id: 'goal', asset_id: '', current_amount: 80000 }])
  await detach
  linkedReads[0]([{ id: 'a' }])
  linkedReads[1]([{ id: 'goal', asset_id: 'a', current_amount: 50000 }])
  await edit
  assert.deepEqual(linkedState.assets, [])
  assert.deepEqual(linkedState.savingsGoals, [{ id: 'goal', asset_id: '', current_amount: 80000 }])
  linked.dispose()

  // A later purchase updates the item and the balance together. An old read
  // or a partial failure cannot restore an earlier completion state.
  const wishReads: { path: string; resolve: (rows: unknown[]) => void; reject: (err: Error) => void }[] = []
  const wishState: Partial<StoreState> = {}
  const wishes = createStoreLoader(path => new Promise((resolve, reject) =>
    wishReads.push({ path, resolve, reject })), patch => Object.assign(wishState, patch))
  const prior = wishes.refreshWishlist()
  const purchase = wishes.refreshWishlist(true)
  assert.deepEqual(wishReads.map(r => r.path), ['/api/wishlist', '/api/wishlist', '/api/assets'])
  wishReads[1].resolve([{ id: 'bag', revision: 1, is_done: true }])
  wishReads[2].resolve([{ id: 'bank', balance: 9000 }])
  assert.equal((await purchase)?.[0].is_done, true)
  wishReads[0].resolve([{ id: 'bag', revision: 0, is_done: false }])
  assert.equal(await prior, null)
  assert.equal(wishState.wishlist?.[0].revision, 1)
  assert.equal(wishState.assets?.[0].balance, 9000)
  const offline = wishes.refreshWishlist()
  wishReads[3].reject(new Error('offline'))
  assert.equal(await offline, null)
  assert.equal(wishState.wishlist?.[0].is_done, true)
  assert.deepEqual(wishState.failedLoads, ['wishlist'])
  const undo = wishes.refreshWishlist()
  wishReads[4].resolve([{ id: 'bag', revision: 2, is_done: false }])
  assert.equal((await undo)?.[0].is_done, false)
  assert.equal(wishState.assets?.[0].balance, 9000)
  assert.deepEqual(wishState.failedLoads, [])
  wishes.dispose()

  // Older balance reads finishing after a newer read or save cannot replace it.
  const pending: ((rows: unknown[]) => void)[] = []
  const balances: number[] = []
  const assets = createStoreLoader(() => new Promise(resolve => pending.push(resolve)), patch => {
    if (patch.assets) balances.push(patch.assets[0].balance)
  })
  const slow = assets.refreshAssets()
  const fast = assets.refreshAssets()
  pending[1]([{ balance: 20 }])
  await fast
  pending[0]([{ balance: 10 }])
  await slow
  assert.deepEqual(balances, [20])
  const stale = assets.refreshAssets()
  assets.changed(['assets'])
  pending[2]([{ balance: 10 }])
  await stale
  assert.deepEqual(balances, [20])
  pending[3]([{ balance: 30 }])
  await delay(0)
  assert.deepEqual(balances, [20, 30])
  const late = assets.refreshAssets()
  assets.dispose()
  pending[4]([{ balance: 1 }])
  await late
  assert.deepEqual(balances, [20, 30])
  console.log('Store partial retry, recovery, stale response and cleanup checks passed')
}

main().catch(error => { console.error(error); process.exitCode = 1 })
