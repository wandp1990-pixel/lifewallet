'use client'

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { useSWRConfig } from 'swr'
import { affectedLedgerQuery, isDeletedAsset, type AssetFailure, type LedgerChange } from './ledger-cache'
import { createStoreLoader, type BudgetData, type StoreKey, type StoreState } from './store-load'
import type { Category, Asset, WishlistItem, Memo } from './types'

interface StoreActions {
  refreshAssets: () => Promise<void>
  transactionsChanged: (options?: { recurring?: boolean }) => void
  recurringChanged: () => void

  addAsset: (a: Asset) => void
  updateAsset: (a: Asset) => void
  deleteAsset: (id: string) => void
  recoverAsset: (id: string, status: number, error?: AssetFailure) => void
  reorderAssets: (assets: Asset[]) => void

  addCategory: (c: Category) => void
  updateCategory: (c: Category) => void
  deleteCategory: (id: string) => void
  applyCategorySettings: (categories: Category[], deletedIds: string[]) => void

  refreshBudgets: (notifyTabs?: boolean) => Promise<BudgetData | null>

  refreshSavingsGoals: (notifyTabs?: boolean) => Promise<void>

  refreshWishlist: (options?: { notify?: boolean; purchase?: boolean }) => Promise<WishlistItem[] | null>

  addMemo: (m: Memo) => void
  updateMemo: (m: Memo) => void
  deleteMemo: (id: string) => void

  refresh: () => Promise<void>
}

const StoreContext = createContext<(StoreState & StoreActions) | null>(null)
const BUDGET_SYNC_KEY = 'lw_budget_changed'
const SAVINGS_SYNC_KEY = 'lw_savings_changed'
const ASSET_SYNC_KEY = 'lw_assets_changed'
const WISHLIST_SYNC_KEY = 'lw_wishlist_changed'
const PURCHASE_SYNC_KEY = 'lw_purchase_changed'
const TRANSACTION_SYNC_KEY = 'lw_transactions_changed'

// Only a change signal crosses tabs. Amounts and category names stay out of storage.
function notifyTabs(key: string) {
  try { localStorage.setItem(key, crypto.randomUUID()) } catch { /* storage may be disabled */ }
}

// 일시적 실패(Turso 콜드스타트·순간 네트워크 끊김)를 짧은 재시도로 흡수한다.
// 이게 없으면 한 번의 순간 실패가 Promise.allSettled에서 영구 빈 데이터로 고착된다. → LF3
async function fetchJson(url: string, retries = 2): Promise<unknown[]> {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(url)
      if (res.status === 401 || res.status === 403) window.location.assign('/login')
      if (!res.ok) throw new Error(`fetch error: ${url} (${res.status})`)
      const rows = await res.json()
      if (!Array.isArray(rows)) throw new Error('invalid list response')
      return rows
    } catch (err) {
      if (attempt >= retries) throw err
      await new Promise(r => setTimeout(r, 400 * (attempt + 1)))
    }
  }
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<StoreState>({
    categories: [],
    assets: [],
    budgets: [],
    savingsGoals: [],
    wishlist: [],
    memos: [],
    ready: false,
    failedLoads: [],
  })

  const [loader] = useState(() => createStoreLoader(fetchJson, patch => {
    setState(previous => ({ ...previous, ...patch }))
  }))
  const { mutate } = useSWRConfig()
  const { refresh, refreshAssets } = loader
  useEffect(() => {
    void refresh()
    return loader.dispose
  }, [loader, refresh])

  useEffect(() => {
    function sync(event: Event) {
      if (event instanceof PageTransitionEvent && !event.persisted) return
      const key = event instanceof StorageEvent ? event.key : null
      if (key && ![BUDGET_SYNC_KEY, SAVINGS_SYNC_KEY, ASSET_SYNC_KEY, WISHLIST_SYNC_KEY, PURCHASE_SYNC_KEY, TRANSACTION_SYNC_KEY].includes(key)) return
      if (!key || key === BUDGET_SYNC_KEY) void loader.refreshBudgets()
      if (!key || key === SAVINGS_SYNC_KEY || key === ASSET_SYNC_KEY) void loader.refreshSavingsGoals()
      if (!key || key === WISHLIST_SYNC_KEY || key === PURCHASE_SYNC_KEY)
        void loader.refreshWishlist(key === PURCHASE_SYNC_KEY)
      if (key === TRANSACTION_SYNC_KEY) void loader.refreshAssets()
      const transactions = !key || key === ASSET_SYNC_KEY || key === TRANSACTION_SYNC_KEY || key === PURCHASE_SYNC_KEY
      const impact = { transactions, recurring: transactions && key !== PURCHASE_SYNC_KEY }
      void mutate(query => affectedLedgerQuery(query, impact), undefined, { revalidate: true })
    }
    window.addEventListener('storage', sync)
    window.addEventListener('online', sync)
    window.addEventListener('pageshow', sync)
    return () => {
      window.removeEventListener('storage', sync)
      window.removeEventListener('online', sync)
      window.removeEventListener('pageshow', sync)
    }
  }, [loader, mutate])

  function invalidate(impact: LedgerChange) {
    // Clearing a cached result also cancels deduplication of a pre-save read.
    // Only mounted queries refetch now. Others load on their next visit.
    // The deleted account cannot be refetched. The other side of a transfer can.
    if (impact.deletedAssetId)
      void mutate(['asset-history', impact.deletedAssetId], undefined, { revalidate: false })
    void mutate(key => affectedLedgerQuery(key, impact), undefined, { revalidate: true })
  }

  function change(keys: StoreKey[], update: (s: StoreState) => StoreState, impact: LedgerChange = {}) {
    setState(update)
    loader.changed(keys)
    if (keys.includes('categories')) notifyTabs(BUDGET_SYNC_KEY)
    if (keys.includes('assets')) notifyTabs(ASSET_SYNC_KEY)
    if (keys.some(key => key !== 'memos')) invalidate(impact)
  }

  const actions: StoreActions = {
    refreshAssets,
    transactionsChanged: options => {
      notifyTabs(TRANSACTION_SYNC_KEY)
      void refreshAssets()
      invalidate({ transactions: true, recurring: options?.recurring })
    },
    recurringChanged: () => invalidate({ recurring: true }),

    addAsset: (a) => change(['assets'], s => ({ ...s, assets: [...s.assets, a] })),
    updateAsset: (a) => change(['assets'], s => ({ ...s, assets: s.assets.map(x => x.id === a.id ? a : x) }), { transactions: true }),
    recoverAsset: (id, status, error) => {
      // A confirmed remote deletion also invalidates recurring entries and
      // clears references. An unrelated 404 must never detach a local asset.
      if (isDeletedAsset(id, status, error)) {
        actions.deleteAsset(id)
      } else if (status === 400 && error?.code === 'CONFLICT') {
        actions.transactionsChanged()
      }
    },
    deleteAsset: (id) => change(['assets', 'categories', 'savingsGoals'], s => ({
      ...s,
      assets: s.assets.filter(x => x.id !== id),
      categories: s.categories.map(c => c.default_asset_id === id ? { ...c, default_asset_id: '' } : c),
      savingsGoals: s.savingsGoals.map(g => g.asset_id === id ? { ...g, asset_id: '' } : g),
    }), { transactions: true, recurring: true, deletedAssetId: id }),
    reorderAssets: (assets) => change(['assets'], s => ({ ...s, assets })),

    addCategory: (c) => change(['categories'], s => ({ ...s, categories: [...s.categories, c] })),
    updateCategory: (c) => change(['categories'], s => ({ ...s, categories: s.categories.map(x => x.id === c.id ? c : x) })),
    deleteCategory: (id) => change(['categories'], s => ({ ...s, categories: s.categories.filter(x => x.id !== id) })),
    applyCategorySettings: (categories, deletedIds) => change(
      ['categories'], s => ({ ...s, categories }),
      { transactions: !!deletedIds.length, recurring: !!deletedIds.length },
    ),

    refreshBudgets: (notify = false) => {
      if (notify) notifyTabs(BUDGET_SYNC_KEY)
      invalidate({})
      return loader.refreshBudgets()
    },

    // A write response may arrive after another tab edits the goal or deletes its asset.
    // Read both collections together instead of applying an old response to local state.
    refreshSavingsGoals: (notify = false) => {
      if (notify) notifyTabs(SAVINGS_SYNC_KEY)
      invalidate({})
      return loader.refreshSavingsGoals()
    },

    refreshWishlist: ({ notify, purchase } = {}) => {
      if (notify) notifyTabs(purchase ? PURCHASE_SYNC_KEY : WISHLIST_SYNC_KEY)
      invalidate({ transactions: purchase })
      return loader.refreshWishlist(purchase)
    },

    addMemo: (m) => change(['memos'], s => ({ ...s, memos: [m, ...s.memos.filter(x => x.id !== m.id)] })),
    updateMemo: (m) => change(['memos'], s => ({ ...s, memos: s.memos.map(x => x.id === m.id ? m : x) })),
    deleteMemo: (id) => change(['memos'], s => ({ ...s, memos: s.memos.filter(x => x.id !== id) })),

    refresh,
  }

  return <StoreContext.Provider value={{ ...state, ...actions }}>{children}</StoreContext.Provider>
}

export function useStore() {
  const ctx = useContext(StoreContext)
  if (!ctx) throw new Error('useStore must be used within StoreProvider')
  return ctx
}
