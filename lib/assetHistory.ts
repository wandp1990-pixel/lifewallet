import { assetBalanceDelta, transactionAffectsBalance } from './finance'
import type { Asset, Transaction } from './types'

// The asset API returns newest first. Rewind all effective movements before
// filtering for display, so later loan draws don't inflate earlier repayments.
export function assetHistory(
  asset: Pick<Asset, 'id' | 'balance' | 'balance_date'>,
  transactions: Transaction[],
) {
  const rows: { tx: Transaction; delta: number; after: number }[] = []
  const excluded: Transaction[] = []
  let balance = asset.balance
  for (const tx of transactions) {
    if (!transactionAffectsBalance(tx, asset)) {
      excluded.push(tx)
      continue
    }
    const delta = assetBalanceDelta(tx, asset.id)
    rows.push({ tx, delta, after: balance })
    balance -= delta
  }
  return { rows, excluded, baseline: balance }
}
