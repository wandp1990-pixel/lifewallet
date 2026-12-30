'use client'

import { Suspense, useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import useSWR from 'swr'
import TransactionForm from '@/components/transaction/TransactionForm'
import { fetcher } from '@/lib/fetcher'
import { useStore } from '@/lib/store'
import type { Transaction, WishlistItem } from '@/lib/types'

// Keep the initial values and the form mounted while another tab refreshes the store.
function PurchaseDraft({ id, revision }: { id: string; revision: string | null }) {
  const { wishlist, ready, failedLoads } = useStore()
  const [original, setOriginal] = useState<WishlistItem>()
  if (!original) {
    if (!ready) return <Loading />
    const item = wishlist.find(w => w.id === id)
    const failed = failedLoads.includes('wishlist')
    if (failed || !item || item.is_done || (revision !== null && String(item.revision) !== revision)) {
      return (
        <div className="p-6 text-center">
          <p role="alert">{failed || !item ? '항목을 불러올 수 없습니다.' : item.is_done
            ? '이미 완료된 항목입니다.' : '위시리스트 항목이 변경됐습니다. 기존 지출을 확인한 뒤 다시 열어주세요.'}</p>
          <Link className="text-[var(--color-primary)]" href="/wishlist">위시리스트로 돌아가기</Link>
        </div>
      )
    }
    setOriginal(item)
    return <Loading />
  }
  return <TransactionForm mode="new" wishlistItem={original}
    initial={{ type: 'expense', amount: original.price, content: original.name }} />
}

function CopyDraft({ id }: { id: string }) {
  const [original, setOriginal] = useState<Transaction>()
  const { data, error } = useSWR<Transaction>(original ? null : `/api/transactions/${encodeURIComponent(id)}`, fetcher)
  if (!original) {
    if (error) return <p role="alert" className="p-6 text-center">복사할 거래를 불러올 수 없습니다.</p>
    if (data) setOriginal(data)
    return <Loading />
  }
  return <TransactionForm mode="new" initial={{ ...original, date: undefined }} />
}

function NewTransactionContent() {
  const searchParams = useSearchParams()
  const copyId = searchParams.get('copy')
  const wishlistId = searchParams.get('wishlist_id')
  const wishlistRevision = searchParams.get('wishlist_revision')
  if (wishlistId) return <PurchaseDraft key={searchParams.toString()} id={wishlistId} revision={wishlistRevision} />
  if (copyId) return <CopyDraft key={copyId} id={copyId} />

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
