import { assetBalanceDelta, transactionAffectsBalance } from './finance'
import type { Asset, Transaction } from './types'

// The asset API returns newest first. Rewind all effective movements before
// filtering for display, so later loan draws don't inflate earlier repayments.
export function assetHistory(
  asset: Pick<Asset, 'id' | 'balance' | 'balance_date'>,
  transactions: Transaction[],
) {
  const rows: { tx: Transaction; delta: number; after: number; separate: boolean }[] = []
  const excluded: Transaction[] = []
  let balance = asset.balance
  // A separately posted entry on or before the cutoff is part of the
  // end-of-day balance, but was not in the originally supplied amount.
  let checkpointBalance = asset.balance_date ? asset.balance : null
  for (const tx of transactions) {
    if (!transactionAffectsBalance(tx, asset)) {
      excluded.push(tx)
      continue
    }
    const delta = assetBalanceDelta(tx, asset.id)
    const separate = tx.date <= asset.balance_date
    if (checkpointBalance !== null && !separate) checkpointBalance -= delta
    rows.push({ tx, delta, after: balance, separate })
    balance -= delta
  }
  return { rows, excluded, baseline: balance, checkpointBalance }
}

// The amount owed is positive on screen. A card charge increases it.
export function historyChange(delta: number, debt: boolean) {
  return debt && delta ? -delta : delta
}
