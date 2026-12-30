import type { Category, Asset, Budget, SavingsGoal, WishlistItem, Memo } from './types'
import type { LedgerChange } from './ledger-cache'

interface StoreData {
  categories: Category[]
  assets: Asset[]
  budgets: Budget[]
  savingsGoals: SavingsGoal[]
  wishlist: WishlistItem[]
  memos: Memo[]
}

export type StoreKey = keyof StoreData
export type BudgetData = Pick<StoreData, 'categories' | 'budgets'>
export interface StoreState extends StoreData {
  ready: boolean
  failedLoads: StoreKey[]
}

const paths: Record<StoreKey, string> = {
  categories: '/api/categories',
  assets: '/api/assets',
  budgets: '/api/budget',
  savingsGoals: '/api/savings',
  wishlist: '/api/wishlist',
  memos: '/api/memos',
}

// Use the same invalidation rules for the writer and every listening tab.
// null impact skips SWR entirely. An empty impact refreshes just the calculated report.
type SyncPlan = { keys: StoreKey[]; impact: LedgerChange | null }
export const syncPlans = {
  lw_budget_changed: { keys: ['categories', 'budgets'], impact: {} },
  lw_category_deleted: { keys: ['categories', 'budgets'], impact: { transactions: true, recurring: true } },
  lw_savings_changed: { keys: ['assets', 'savingsGoals'], impact: {} },
  lw_assets_changed: { keys: ['assets'], impact: { transactions: true } },
  lw_asset_deleted: { keys: ['assets', 'categories', 'savingsGoals'], impact: { transactions: true, recurring: true } },
  lw_wishlist_changed: { keys: ['wishlist'], impact: {} },
  lw_purchase_changed: { keys: ['wishlist', 'assets'], impact: { transactions: true } },
  lw_transactions_changed: { keys: ['assets'], impact: { transactions: true } },
  lw_recurring_entry_changed: { keys: ['assets'], impact: { transactions: true, recurring: true } },
  lw_recurring_changed: { keys: [], impact: { recurring: true } },
  lw_memos_changed: { keys: ['memos'], impact: null },
} satisfies Record<string, SyncPlan>

export type SyncKey = keyof typeof syncPlans
export function isSyncKey(key: string): key is SyncKey {
  return Object.hasOwn(syncPlans, key)
}

// Each collection has its own active request. A later read or a local write
// supersedes both a pending response and any retry scheduled for that key.
export function createStoreLoader(
  request: (url: string) => Promise<unknown[]>,
  apply: (patch: Partial<StoreState>) => void,
  retryDelay = 2000,
) {
  const active = new Map<StoreKey, symbol>()
  const failed = new Set<StoreKey>()
  const waiting = new Set(Object.keys(paths))
  const timers = new Set<ReturnType<typeof setTimeout>>()

  async function load(keys?: StoreKey[], retries = 3) {
    const selected = keys ?? Object.keys(paths) as StoreKey[]
    if (!selected.length) return
    const batch = Symbol()
    for (const key of selected) active.set(key, batch)
    const current = (key: StoreKey) => active.get(key) === batch
    const results = await Promise.allSettled(selected.map(key => request(paths[key])))
    if (!selected.some(current)) return

    const patch: Partial<StoreState> = {}
    const retry: StoreKey[] = []
    results.forEach((result, index) => {
      const key = selected[index]
      if (!current(key)) return
      waiting.delete(key)
      if (result.status === 'fulfilled') {
        Object.assign(patch, { [key]: result.value })
        failed.delete(key)
        active.delete(key)
      } else {
        failed.add(key)
        if (retries) retry.push(key)
        else active.delete(key)
      }
    })
    // An event may replace one or all reads before the initial batch finishes.
    if (!waiting.size) patch.ready = true
    apply({ ...patch, failedLoads: [...failed] })

    if (retry.length) {
      const timer = setTimeout(() => {
        timers.delete(timer)
        void load(retry.filter(current), retries - 1)
      }, retryDelay)
      timers.add(timer)
    }
    return patch
  }

  return {
    sync: async (key: SyncKey | null) => { await load(key ? syncPlans[key].keys : undefined) },
    refresh: async () => { await load(failed.size ? [...failed] : undefined) },
    refreshAssets: async () => { await load(['assets']) },
    refreshSavingsGoals: async () => { await load(syncPlans.lw_savings_changed.keys) },
    async refreshWishlist(purchase = false): Promise<WishlistItem[] | null> {
      const patch = await load(purchase ? syncPlans.lw_purchase_changed.keys : syncPlans.lw_wishlist_changed.keys)
      return patch?.wishlist ?? null
    },
    async refreshBudgets(): Promise<BudgetData | null> {
      const patch = await load(syncPlans.lw_budget_changed.keys)
      // A failed or superseded read cannot confirm the result of a save.
      return patch?.categories && patch.budgets ? { categories: patch.categories, budgets: patch.budgets } : null
    },
    dispose: () => {
      active.clear()
      failed.clear()
      timers.forEach(timer => clearTimeout(timer))
      timers.clear()
    },
  }
}
