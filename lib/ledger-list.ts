import { getOutflowAmount } from './finance'
import type { Asset, Category, Transaction } from './types'

export type FilterType = 'all' | 'income' | 'expense' | 'transfer' | 'loan_repayment' | 'loan_received'
export type SortType = 'newest' | 'oldest'

interface Options {
  search: string
  assetFilter: string
  categoryFilter: string
  filter: FilterType
  sort: SortType
}

export function ledgerList(
  transactions: Transaction[],
  assets: Pick<Asset, 'id' | 'group_type' | 'name'>[],
  categories: Pick<Category, 'id' | 'name'>[],
  { search, assetFilter, categoryFilter, filter, sort }: Options,
) {
  const query = search.trim().normalize('NFKC').toLowerCase()
  const amount = /^(?:\d+|\d{1,3}(?:,\d{3})+)\s*원?$/.test(query)
    ? Number(query.replace(/[,\s원]/g, '')) : null
  const assetMap = new Map(assets.map(a => [a.id, a]))
  const categoryMap = new Map(categories.map(c => [c.id, c.name]))
  const usedAssets = new Set<string>()
  const usedCategories = new Set<string>()
  const counts: Record<FilterType, number> = { all: 0, income: 0, expense: 0, transfer: 0, loan_received: 0, loan_repayment: 0 }
  const totals = { income: 0, expense: 0, transfer: 0, loan_received: 0, loan_repayment: 0 }
  const filtered: Transaction[] = []
  for (const tx of transactions) {
    if (tx.type === 'asset') continue
    const ids = [tx.asset_id, tx.from_asset_id, tx.to_asset_id].filter(Boolean)
    for (const id of ids) usedAssets.add(id)
    if (tx.category_id) usedCategories.add(tx.category_id)
    if (assetFilter && !ids.includes(assetFilter)) continue
    if (categoryFilter && tx.category_id !== categoryFilter) continue
    if (query && tx.amount !== amount) {
      const values = [tx.content, tx.note, categoryMap.get(tx.category_id), ...ids.map(id => assetMap.get(id)?.name)]
      if (!values.some(value => value?.normalize('NFKC').toLowerCase().includes(query))) continue
    }
    const type = tx.type === 'transfer' && assetMap.get(tx.from_asset_id)?.group_type === 'loan'
      ? 'loan_received' : tx.type
    // Each type button shows how many results it would return under the other filters.
    counts.all++
    counts[type]++
    if (filter !== 'all' && type !== filter) continue
    totals[type] += tx.amount
    filtered.push(tx)
  }
  const order = sort === 'oldest' ? 1 : -1
  filtered.sort((a, b) => order * (a.date.localeCompare(b.date) || a.created_at.localeCompare(b.created_at)))
  const outflow = getOutflowAmount(filtered)
  return { filtered, counts, totals, outflow, usedAssets, usedCategories }
}

export function listDates(dates: string[], sort: SortType) {
  const ordered = [...new Set(dates)].sort()
  return sort === 'oldest' ? ordered : ordered.reverse()
}
