import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { createStoreLoader, type StoreState } from '../lib/store-load'

async function main() {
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
  assert.equal(calls.length, 7)
  unavailable = new Set()
  await delay(15)
  assert.deepEqual(calls.slice(7), ['/api/budget', '/api/memos'])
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
  loader.dispose()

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
