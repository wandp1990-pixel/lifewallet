'use client'

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { useSWRConfig } from 'swr'
import { affectedLedgerQuery, isDeletedAsset, type AssetFailure, type LedgerChange } from './ledger-cache'
import { createStoreLoader, isSyncKey, syncPlans, type BudgetData, type StoreState, type SyncKey } from './store-load'
import type { WishlistItem } from './types'

interface StoreActions {
  refreshAssets: () => Promise<void>
  transactionsChanged: (options?: { recurring?: boolean }) => void
  recurringChanged: () => void

  assetsChanged: () => Promise<void>
  deleteAsset: (id: string) => void
  recoverAsset: (id: string, status: number, error?: AssetFailure) => void
  categoriesChanged: (removed: boolean) => Promise<void>
  refreshBudgets: (notifyTabs?: boolean) => Promise<BudgetData | null>

  refreshSavingsGoals: (notifyTabs?: boolean) => Promise<void>

  refreshWishlist: (options?: { notify?: boolean; purchase?: boolean }) => Promise<WishlistItem[] | null>

  refreshMemos: (notify?: boolean) => Promise<void>
  refresh: () => Promise<void>
}

const StoreContext = createContext<(StoreState & StoreActions) | null>(null)
// Only a change signal crosses tabs. Amounts and category names stay out of storage.
function notifyTabs(key: SyncKey) {
  try { localStorage.setItem(key, crypto.randomUUID()) } catch { /* storage may be disabled */ }
}

// 일시적 실패(Turso 콜드스타트·순간 네트워크 끊김)를 짧은 재시도로 흡수한다.
// 이게 없으면 한 번의 순간 실패가 Promise.allSettled에서 영구 빈 데이터로 고착된다. → LF3
async function fetchJson(url: string, retries = 2): Promise<unknown[]> {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(url, { cache: 'no-store' })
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

  const invalidate = useCallback((key: SyncKey | null, deletedAssetId?: string) => {
    const impact: LedgerChange | null = key ? syncPlans[key].impact : { transactions: true, recurring: true }
    if (!impact) return
    // Clear stale ranges even if there is no mounted view. A confirmed deletion
    // must clear the old history without requesting it again.
    if (deletedAssetId)
      void mutate(['asset-history', deletedAssetId], undefined, { revalidate: false })
    const change = deletedAssetId ? { ...impact, deletedAssetId } : impact
    void mutate(query => affectedLedgerQuery(query, change), undefined, { revalidate: true })
  }, [mutate])

  useEffect(() => {
    function sync(event: Event) {
      if (event instanceof PageTransitionEvent && !event.persisted) return
      const key = event instanceof StorageEvent ? event.key : null
      if (key !== null && !isSyncKey(key)) return
      // A reconnect or restoration from the back/forward cache may have missed
      // any write, including changes to data that last loaded successfully.
      invalidate(key)
      void loader.sync(key)
    }
    window.addEventListener('storage', sync)
    window.addEventListener('online', sync)
    window.addEventListener('pageshow', sync)
    return () => {
      window.removeEventListener('storage', sync)
      window.removeEventListener('online', sync)
      window.removeEventListener('pageshow', sync)
    }
  }, [loader, invalidate])

  function changed(key: SyncKey, notify = true) {
    if (notify) notifyTabs(key)
    invalidate(key)
    return loader.sync(key)
  }

  function removeAsset(id: string, notify: boolean) {
    // Only a server-confirmed deletion can detach local references.
    setState(s => ({
      ...s,
      assets: s.assets.filter(x => x.id !== id),
      categories: s.categories.map(c => c.default_asset_id === id ? { ...c, default_asset_id: '' } : c),
      savingsGoals: s.savingsGoals.map(g => g.asset_id === id ? { ...g, asset_id: '' } : g),
    }))
    if (notify) notifyTabs('lw_asset_deleted')
    invalidate('lw_asset_deleted', id)
    void loader.sync('lw_asset_deleted')
  }

  const actions: StoreActions = {
    refreshAssets,
    transactionsChanged: options => {
      void changed(options?.recurring ? 'lw_recurring_entry_changed' : 'lw_transactions_changed')
    },
    recurringChanged: () => { void changed('lw_recurring_changed') },

    // An edit response may predate a different tab's committed debit or edit.
    // Never replace current balances or categories with the write receipt.
    assetsChanged: () => changed('lw_assets_changed'),
    deleteAsset: id => removeAsset(id, true),
    recoverAsset: (id, status, error) => {
      if (isDeletedAsset(id, status, error)) removeAsset(id, false)
      else if (status === 400 && error?.code === 'CONFLICT') void changed('lw_assets_changed', false)
    },
    categoriesChanged: removed => changed(removed ? 'lw_category_deleted' : 'lw_budget_changed'),

    refreshBudgets: (notify = false) => {
      if (notify) notifyTabs('lw_budget_changed')
      invalidate('lw_budget_changed')
      return loader.refreshBudgets()
    },
    refreshSavingsGoals: (notify = false) => changed('lw_savings_changed', notify),
    refreshWishlist: ({ notify, purchase } = {}) => {
      const key = purchase ? 'lw_purchase_changed' : 'lw_wishlist_changed'
      if (notify) notifyTabs(key)
      invalidate(key)
      return loader.refreshWishlist(purchase)
    },
    refreshMemos: (notify = false) => changed('lw_memos_changed', notify),
    refresh,
  }

  return <StoreContext.Provider value={{ ...state, ...actions }}>{children}</StoreContext.Provider>
}

export function useStore() {
  const ctx = useContext(StoreContext)
  if (!ctx) throw new Error('useStore must be used within StoreProvider')
  return ctx
}
