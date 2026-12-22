'use client'

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { createStoreLoader, type StoreKey, type StoreState } from './store-load'
import { applyBudgetChanges, type BudgetChange } from './budget'
import type { Transaction, Category, Asset, SavingsGoal, WishlistItem, Memo } from './types'

interface StoreActions {
  addTransaction: (t: Transaction) => void
  updateTransaction: (t: Transaction) => void
  deleteTransaction: (id: string) => void

  addAsset: (a: Asset) => void
  updateAsset: (a: Asset) => void
  deleteAsset: (id: string) => void
  reorderAssets: (assets: Asset[]) => void

  addCategory: (c: Category) => void
  updateCategory: (c: Category) => void
  deleteCategory: (id: string) => void
  applyCategorySettings: (categories: Category[], deletedIds: string[]) => void

  updateBudgets: (year: number, month: number, changes: BudgetChange[]) => void

  addSavingsGoal: (g: SavingsGoal) => void
  updateSavingsGoal: (g: SavingsGoal) => void
  deleteSavingsGoal: (id: string) => void

  addWishlistItem: (w: WishlistItem) => void
  updateWishlistItem: (w: WishlistItem) => void
  deleteWishlistItem: (id: string) => void

  addMemo: (m: Memo) => void
  updateMemo: (m: Memo) => void
  deleteMemo: (id: string) => void

  refreshAssets: () => void
  refresh: () => Promise<void>
}

const StoreContext = createContext<(StoreState & StoreActions) | null>(null)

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
    transactions: [],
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
  const { refresh, refreshAssets } = loader
  useEffect(() => {
    void refresh()
    return loader.dispose
  }, [loader, refresh])

  function change(keys: StoreKey[], update: (s: StoreState) => StoreState) {
    setState(update)
    loader.changed(keys)
  }

  const actions: StoreActions = {
    addTransaction: (t) => { change(['transactions'], s => ({ ...s, transactions: [t, ...s.transactions] })); refreshAssets() },
    updateTransaction: (t) => { change(['transactions'], s => ({ ...s, transactions: s.transactions.map(x => x.id === t.id ? t : x) })); refreshAssets() },
    deleteTransaction: (id) => { change(['transactions'], s => ({ ...s, transactions: s.transactions.filter(x => x.id !== id) })); refreshAssets() },

    addAsset: (a) => change(['assets'], s => ({ ...s, assets: [...s.assets, a] })),
    updateAsset: (a) => change(['assets'], s => ({ ...s, assets: s.assets.map(x => x.id === a.id ? a : x) })),
    deleteAsset: (id) => change(['assets', 'transactions', 'categories', 'savingsGoals'], s => ({
      ...s,
      assets: s.assets.filter(x => x.id !== id),
      transactions: s.transactions.map(t => ({
        ...t,
        asset_id: t.asset_id === id ? '' : t.asset_id,
        from_asset_id: t.from_asset_id === id ? '' : t.from_asset_id,
        to_asset_id: t.to_asset_id === id ? '' : t.to_asset_id,
      })),
      categories: s.categories.map(c => c.default_asset_id === id ? { ...c, default_asset_id: '' } : c),
      savingsGoals: s.savingsGoals.map(g => g.asset_id === id ? { ...g, asset_id: '' } : g),
    })),
    reorderAssets: (assets) => change(['assets'], s => ({ ...s, assets })),

    addCategory: (c) => change(['categories'], s => ({ ...s, categories: [...s.categories, c] })),
    updateCategory: (c) => change(['categories'], s => ({ ...s, categories: s.categories.map(x => x.id === c.id ? c : x) })),
    deleteCategory: (id) => change(['categories'], s => ({ ...s, categories: s.categories.filter(x => x.id !== id) })),
    applyCategorySettings: (categories, deletedIds) => change(deletedIds.length ? ['categories', 'transactions'] : ['categories'], s => ({
      ...s,
      categories,
      transactions: deletedIds.length
        ? s.transactions.map(t => deletedIds.includes(t.category_id) ? { ...t, category_id: '' } : t)
        : s.transactions,
    })),

    updateBudgets: (year, month, changes) => change(['budgets'], s => ({
      ...s,
      budgets: applyBudgetChanges(s.budgets, year, month, changes),
    })),

    addSavingsGoal: (g) => change(['savingsGoals'], s => ({ ...s, savingsGoals: [...s.savingsGoals, g] })),
    updateSavingsGoal: (g) => change(['savingsGoals'], s => ({ ...s, savingsGoals: s.savingsGoals.map(x => x.id === g.id ? g : x) })),
    deleteSavingsGoal: (id) => change(['savingsGoals'], s => ({ ...s, savingsGoals: s.savingsGoals.filter(x => x.id !== id) })),

    addWishlistItem: (w) => change(['wishlist'], s => ({ ...s, wishlist: [...s.wishlist, w] })),
    updateWishlistItem: (w) => change(['wishlist'], s => ({ ...s, wishlist: s.wishlist.map(x => x.id === w.id ? w : x) })),
    deleteWishlistItem: (id) => change(['wishlist'], s => ({ ...s, wishlist: s.wishlist.filter(x => x.id !== id) })),

    addMemo: (m) => change(['memos'], s => ({ ...s, memos: [m, ...s.memos.filter(x => x.id !== m.id)] })),
    updateMemo: (m) => change(['memos'], s => ({ ...s, memos: s.memos.map(x => x.id === m.id ? m : x) })),
    deleteMemo: (id) => change(['memos'], s => ({ ...s, memos: s.memos.filter(x => x.id !== id) })),

    refreshAssets,
    refresh,
  }

  return <StoreContext.Provider value={{ ...state, ...actions }}>{children}</StoreContext.Provider>
}

export function useStore() {
  const ctx = useContext(StoreContext)
  if (!ctx) throw new Error('useStore must be used within StoreProvider')
  return ctx
}
