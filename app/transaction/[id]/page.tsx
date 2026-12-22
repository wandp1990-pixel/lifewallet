'use client'

import { useState, useEffect, use } from 'react'
import TransactionForm from '@/components/transaction/TransactionForm'
import type { Transaction } from '@/lib/types'

interface Props {
  params: Promise<{ id: string }>
}

export default function EditTransactionPage({ params }: Props) {
  const { id } = use(params)
  return <TransactionEditor key={id} id={id} />
}

function TransactionEditor({ id }: { id: string }) {
  const [transaction, setTransaction] = useState<Transaction | null>(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      try {
        const res = await fetch(`/api/transactions/${encodeURIComponent(id)}`, {
          signal: controller.signal, cache: 'no-store',
        })
        if (res.status === 401 || res.status === 403) {
          window.location.assign('/login')
          return
        }
        if (res.status === 404) {
          setError('거래를 찾을 수 없습니다.')
          return
        }
        if (!res.ok) throw new Error()
        const tx = await res.json()
        if (tx?.id !== id) throw new Error()
        setTransaction(tx)
      } catch {
        if (!controller.signal.aborted) setError('거래를 불러오지 못했습니다.')
      }
    }
    load()
    return () => controller.abort()
  }, [id, attempt])

  if (!transaction) {
    return (
      <div className="flex flex-col items-center gap-3 py-16 text-[var(--color-text-sub)]">
        <p className="text-sm" role={error ? 'alert' : 'status'}>{error || '불러오는 중…'}</p>
        {error && (
          <button className="text-[var(--color-primary)]" onClick={() => { setError(''); setAttempt(n => n + 1) }}>
            다시 시도
          </button>
        )}
      </div>
    )
  }

  return <TransactionForm mode="edit" initial={transaction} transactionId={id} />
}
