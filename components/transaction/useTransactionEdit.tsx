'use client'

import { useState } from 'react'
import { useStore } from '@/lib/store'
import type { Asset, Transaction } from '@/lib/types'
import { transactionEditSnapshot, type TransactionFields } from './transactionFields'

interface CheckpointRefresh {
  initial: Transaction
  previous: Transaction
  staleAssets: Asset[]
}

export function useTransactionEdit(initial: Transaction | undefined, fields: TransactionFields | null) {
  const { assets, transactionsChanged, failedLoads, refresh } = useStore()
  const [checkpoint, setCheckpoint] = useState<CheckpointRefresh | null>(null)
  if (checkpoint && checkpoint.initial !== initial) setCheckpoint(null)
  const current = checkpoint?.initial === initial ? checkpoint : null
  const previous = current?.previous ?? initial
  // The loader retains the old list on failure. Never pair refreshed flags
  // with that stale list or enable a second save while the read is pending.
  const pending = current?.staleAssets === assets
  const snapshot = previous && fields && !pending ? transactionEditSnapshot(previous, fields, assets) : null

  function handleConflict(detail?: { code: string; details: { balance_effects: Record<string, boolean> } }) {
    if (!initial || detail?.code !== 'CHECKPOINT_CONFLICT') return false
    setCheckpoint({
      initial,
      previous: { ...initial, balance_effects: detail.details.balance_effects },
      staleAssets: assets,
    })
    transactionsChanged()
    return true
  }

  const notice = pending && (failedLoads.includes('assets')
    ? <>잔액 기준일을 불러오지 못했습니다. <button type="button" className="underline" onClick={() => void refresh()}>다시 시도</button></>
    : '변경된 잔액 기준일을 불러오는 중입니다.')
  return { previous, snapshot, refreshed: !!current && !pending, handleConflict, notice }
}
