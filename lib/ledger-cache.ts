export interface LedgerChange {
  transactions?: boolean
  recurring?: boolean
}

// All financial changes affect the calculated report, but a saved AI analysis
// is a separate document. Transaction ranges include monthly, yearly and
// six-month dashboard queries, even when the corresponding page is not open.
export function affectedLedgerQuery(key: unknown, change: LedgerChange) {
  if (Array.isArray(key)) return !!change.transactions && key[0] === 'asset-history'
  if (typeof key !== 'string') return false
  const path = key.split('?', 1)[0]
  if (path === '/api/report') return true
  if (path === '/api/recurring') return !!change.recurring
  return !!change.transactions && (path === '/api/transactions' || path.startsWith('/api/transactions/'))
}
