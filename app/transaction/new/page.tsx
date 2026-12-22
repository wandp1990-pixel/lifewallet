'use client'

import { Suspense } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import useSWR from 'swr'
import TransactionForm from '@/components/transaction/TransactionForm'
import { fetcher } from '@/lib/fetcher'
import { useStore } from '@/lib/store'
import type { Transaction } from '@/lib/types'

function NewTransactionContent() {
  const searchParams = useSearchParams()
  const copyId = searchParams.get('copy')
  const wishlistId = searchParams.get('wishlist_id')
  const { wishlist, ready } = useStore()
  const { data: source, error } = useSWR<Transaction>(
    copyId && !wishlistId ? `/api/transactions/${encodeURIComponent(copyId)}` : null, fetcher
  )

  // Mount the form only once its initial values are known.
  if (wishlistId) {
    if (!ready) return <Loading />
    const item = wishlist.find(w => w.id === wishlistId)
    if (!item || item.is_done) {
      return (
        <div className="p-6 text-center">
          <p>{item ? '이미 완료된 항목입니다.' : '항목을 불러올 수 없습니다.'}</p>
          <Link className="text-[var(--color-primary)]" href="/wishlist">위시리스트로 돌아가기</Link>
        </div>
      )
    }
    return <TransactionForm key={item.id} mode="new" wishlistItem={item}
      initial={{ type: 'expense', amount: item.price, content: item.name }} />
  }

  if (copyId) {
    if (error) return <p role="alert" className="p-6 text-center">복사할 거래를 불러올 수 없습니다.</p>
    if (!source) return <Loading />
    return <TransactionForm key={copyId} mode="new" initial={{ ...source, date: undefined }} />
  }

  const type = searchParams.get('type')
  const initial: Partial<Transaction> = {
    amount: Number(searchParams.get('amount')) || 0,
    content: searchParams.get('content') ?? '',
  }
  if (type === 'expense' || type === 'income' || type === 'transfer' || type === 'loan_repayment') initial.type = type
  return <TransactionForm key={searchParams.toString()} mode="new" initial={initial} />
}

function Loading() {
  return <div className="flex items-center justify-center py-16 text-[var(--color-text-sub)]">불러오는 중…</div>
}

export default function NewTransactionPage() {
  return <Suspense fallback={<Loading />}><NewTransactionContent /></Suspense>
}
