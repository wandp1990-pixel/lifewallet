import type { Category, Asset, Budget, SavingsGoal, WishlistItem, Memo } from './types'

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

// Each collection has its own active request. A later read or a local write
// supersedes both a pending response and any retry scheduled for that key.
export function createStoreLoader(
  request: (url: string) => Promise<unknown[]>,
  apply: (patch: Partial<StoreState>) => void,
  retryDelay = 2000,
) {
  const active = new Map<StoreKey, symbol>()
  const failed = new Set<StoreKey>()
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
    if (!keys) patch.ready = true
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
    refresh: async () => { await load(failed.size ? [...failed] : undefined) },
    refreshAssets: async () => { await load(['assets']) },
    refreshSavingsGoals: async () => { await load(['assets', 'savingsGoals']) },
    async refreshWishlist(purchase = false): Promise<WishlistItem[] | null> {
      const patch = await load(purchase ? ['wishlist', 'assets'] : ['wishlist'])
      return patch?.wishlist ?? null
    },
    async refreshBudgets(): Promise<BudgetData | null> {
      const patch = await load(['categories', 'budgets'])
      // A failed or superseded read cannot confirm the result of a save.
      return patch?.categories && patch.budgets ? { categories: patch.categories, budgets: patch.budgets } : null
    },
    changed: (keys: StoreKey[]) => {
      const stale = keys.filter(key => active.has(key))
      if (stale.length) void load(stale)
    },
    dispose: () => {
      active.clear()
      failed.clear()
      timers.forEach(timer => clearTimeout(timer))
      timers.clear()
    },
  }
}
