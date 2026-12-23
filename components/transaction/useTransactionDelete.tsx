'use client'

import { useState } from 'react'
import type { Transaction } from '@/lib/types'
import { useStore } from '@/lib/store'
import { useLedgerRequest } from '@/lib/use-ledger-request'
import { formatAmount } from '@/lib/utils'

export function useTransactionDelete(onDeleted: (id: string) => void) {
  const ledgerRequest = useLedgerRequest()
  const { recurringChanged } = useStore()
  // Freeze the original transaction when opening the dialog, even if the list refreshes.
  const [target, setTarget] = useState<Transaction | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState('')

  async function confirmDelete() {
    if (!target || deleting) return
    setDeleting(true)
    setError('')
    try {
      const res = await ledgerRequest(`/api/transactions/${encodeURIComponent(target.id)}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ previous: target }),
      })
      const result = await res.json()
      if (!res.ok || result?.ok !== true) {
        setError(res.status < 500 && typeof result?.error === 'string' ? result.error : '삭제 결과를 확인하지 못했습니다. 다시 시도해주세요.')
        return
      }
      if (result.recurring_released) recurringChanged()
      setTarget(null)
      onDeleted(target.id)
    } catch {
      setError('삭제 결과를 확인하지 못했습니다. 다시 시도해주세요.')
    } finally {
      setDeleting(false)
    }
  }

  return {
    openDelete(tx: Transaction) { setError(''); setTarget(tx) },
    dialogProps: {
      open: !!target,
      title: '거래를 삭제할까요?',
      description: target && (
        <>
          <span className="block font-medium text-[var(--color-text)]">{target.content || '(내용 없음)'}</span>
          <span className="mt-1 block">{target.date} · {formatAmount(target.amount)}원 거래가 삭제됩니다.</span>
          {error && <span role="alert" className="mt-2 block font-medium text-[var(--color-expense)]">{error}</span>}
        </>
      ),
      confirmLabel: '삭제',
      loading: deleting,
      onConfirm: confirmDelete,
      onClose: () => setTarget(null),
    },
  }
}
