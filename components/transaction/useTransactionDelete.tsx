'use client'

import { useRef, useState } from 'react'
import type { Transaction } from '@/lib/types'
import { useStore } from '@/lib/store'
import { useLedgerRequest } from '@/lib/use-ledger-request'
import { formatAmount } from '@/lib/utils'
import { transactionDeleteSnapshot, type DeleteSnapshot } from './transactionFields'
import { DeleteTransactionPreview } from './TransactionBalancePreview'

const labels = { income: '수입', expense: '지출', transfer: '이체', loan_repayment: '대출 상환', asset: '자산' }
const retryMessage = '삭제 결과를 확인하지 못했습니다. 같은 요청으로 다시 시도해주세요.'

export function useTransactionDelete(onDeleted: (id: string) => void) {
  const ledgerRequest = useLedgerRequest()
  const { assets, categories, recurringChanged, transactionsChanged, refreshAssets } = useStore()
  const [target, setTarget] = useState<DeleteSnapshot | null>(null)
  const [deleting, setDeleting] = useState(false)
  const pending = useRef(false)
  const [error, setError] = useState('')
  const [changed, setChanged] = useState(false)
  const [missing, setMissing] = useState<'transaction' | 'asset' | null>(null)
  const tx = target?.previous
  const category = tx?.category_id && categories.find(c => c.id === tx.category_id)?.name

  async function confirmDelete() {
    if (!target?.guard || pending.current || missing) return
    pending.current = true
    setDeleting(true)
    setError('')
    const { id } = target.previous
    try {
      const res = await ledgerRequest(`/api/transactions/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(target.guard),
      })
      const result = await res.json()
      if (!res.ok || result?.ok !== true) {
        const detail = result?.error_detail
        if (detail?.code === 'DELETE_CONFLICT') {
          // Both parts were read in the same write transaction. Never retry a
          // different deletion automatically, even if only the balance changed.
          const latest = detail.details
          if (latest?.transaction?.id !== id || !Array.isArray(latest.assets)) throw new Error()
          setTarget(transactionDeleteSnapshot(latest.transaction, latest.assets))
          setChanged(true)
        } else if (detail?.code === 'NOT_FOUND') {
          const gone = detail.details?.entity === 'transactions'
          setMissing(gone ? 'transaction' : 'asset')
          setError(gone
            ? '다른 곳에서 이미 삭제된 거래입니다.'
            : '연결된 계좌를 찾을 수 없어 삭제하지 않았습니다.')
          return
        }
        setError(res.status < 500 && typeof result?.error === 'string' ? result.error : retryMessage)
        return
      }
      if (result.recurring_released) recurringChanged()
      setTarget(null)
      onDeleted(id)
    } catch {
      setError(retryMessage)
    } finally {
      pending.current = false
      setDeleting(false)
    }
  }

  return {
    openDelete(original: Transaction) {
      setError('')
      setChanged(false)
      setMissing(null)
      setTarget(transactionDeleteSnapshot(original, assets))
    },
    dialogProps: {
      open: !!target,
      title: '거래를 삭제할까요?',
      description: target && tx && (
        <>
          {error && <p role="alert" className="mb-2 font-medium text-[var(--color-expense-strong)]">{error}</p>}
          {!missing && (
            <>
              <p className="font-medium text-[var(--color-text)]">{tx.content || '(내용 없음)'}</p>
              <p>{tx.date} · {labels[tx.type]} {formatAmount(tx.amount)}원</p>
              {tx.fee > 0 && <p>{tx.type === 'loan_repayment' ? '이자' : '수수료'} {formatAmount(tx.fee)}원</p>}
              {category && <p>{category}</p>}
              {tx.note && <p>메모 · {tx.note}</p>}
              {target.error && <p role="alert" className="mt-2 text-[var(--color-expense-strong)]">{target.error}</p>}
              <DeleteTransactionPreview rows={target.rows} />
            </>
          )}
        </>
      ),
      confirmLabel: changed ? '확인 후 삭제' : '삭제',
      confirmDisabled: !target?.guard || !!missing,
      loading: deleting,
      onConfirm: confirmDelete,
      onClose() {
        if (pending.current) return
        setTarget(null)
        // A list refresh can unmount the row. Defer it until the dialog closes.
        if (missing === 'transaction' && tx) {
          recurringChanged()
          onDeleted(tx.id)
        } else if (changed || error) transactionsChanged({ recurring: !!error })
        else if (!target?.guard) void refreshAssets()
      },
    },
  }
}
