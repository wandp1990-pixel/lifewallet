'use client'

import { useRef, useState } from 'react'
import { useStore } from '@/lib/store'
import { todayStr } from '@/lib/utils'
import type { Asset, Transaction } from '@/lib/types'
import {
  newTransactionSnapshot, transactionEditSnapshot,
  type CheckpointChoice, type CheckpointChoices, type TransactionFields,
} from './transactionFields'

interface CheckpointRefresh {
  initial?: Transaction
  previous?: Transaction
  staleAssets: Asset[]
}

export function useTransactionEdit(initial: Transaction | undefined, fields: TransactionFields | null, date: string) {
  const { assets, transactionsChanged, failedLoads, refreshAssets, refresh } = useStore()
  const [checkpoint, setCheckpoint] = useState<CheckpointRefresh | null>(null)
  if (checkpoint && checkpoint.initial !== initial) setCheckpoint(null)
  const current = checkpoint?.initial === initial ? checkpoint : null
  const previous = current?.previous ?? initial
  // Don't re-use an answer for a different payment, including a switch back to
  // a previously selected account. Cutoff changes are checked per account below.
  const key = !initial && fields ? JSON.stringify([date, fields.type, fields.amount, fields.fee,
    fields.asset_id, fields.from_asset_id, fields.to_asset_id]) : ''
  const [selection, setSelection] = useState<{ key: string; answers: CheckpointChoices } | null>(null)
  if (selection && selection.key !== key) setSelection(null)
  const answers = selection?.key === key ? selection.answers : {}
  const previewRef = useRef<HTMLDivElement>(null)

  function choose(asset: Pick<Asset, 'id' | 'balance_date'>, value: CheckpointChoice) {
    setSelection({ key, answers: { ...answers, [asset.id]: { cutoff: asset.balance_date, value } } })
  }

  function reset() {
    setSelection(null)
    setCheckpoint(null)
  }

  // The loader retains the old list on failure. Never allow a second save with it.
  const pending = current?.staleAssets === assets
  const snapshot = previous && fields && !pending ? transactionEditSnapshot(previous, fields, assets) : null
  const creation = !initial && fields && !pending && date <= todayStr()
    ? newTransactionSnapshot(fields, date, assets, answers) : null

  function handleConflict(detail?: { code: string; details?: { balance_effects?: Record<string, boolean> } }) {
    if (detail?.code !== 'CHECKPOINT_CONFLICT') return false
    setCheckpoint({
      initial,
      previous: initial && { ...initial, balance_effects: detail.details?.balance_effects ?? initial.balance_effects },
      staleAssets: assets,
    })
    // A full transaction invalidation can unmount a copy or purchase form.
    if (initial) transactionsChanged()
    else void refreshAssets()
    return true
  }

  const unavailable = failedLoads.includes('assets') || failedLoads.includes('categories')
  const notice = unavailable
    ? <>계좌 또는 분류를 불러오지 못했습니다. 입력은 유지됩니다. <button type="button" className="underline" onClick={() => void refresh()}>다시 시도</button></>
    : pending && '변경된 잔액 기준일을 불러오는 중입니다.'
  return {
    previous, snapshot, creation, guard: snapshot?.guard ?? creation?.guard,
    refreshed: !!current && !pending, handleConflict, notice, choose, reset, previewRef,
    clearChoices: () => setSelection(null),
  }
}
