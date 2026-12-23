'use client'

import { useRouter } from 'next/navigation'
import { useWishlistMutation } from './useWishlistMutation'
import { formatAmount } from '@/lib/utils'
import type { WishlistItem } from '@/lib/types'

interface Props {
  item: WishlistItem
  onConfirmDone: () => void
  onCancel: () => void
}

export default function WishlistCompleteDialog({ item, onConfirmDone, onCancel }: Props) {
  const router = useRouter()
  const { save, saving, error } = useWishlistMutation()

  function handleCreateExpense() {
    onCancel()
    router.push(`/transaction/new?wishlist_id=${encodeURIComponent(item.id)}&wishlist_revision=${item.revision}`)
  }

  async function handleDoneOnly() {
    if (await save('PATCH', item, { is_done: true })) onConfirmDone()
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
      <div className="bg-[var(--color-surface)] rounded-2xl p-6 mx-4 max-w-sm w-full shadow-[0px_8px_24px_rgba(0,0,0,0.16)]">
        <p className="text-[16px] font-semibold text-[var(--color-text)] mb-2">
          {item.name}을(를) 구매하셨나요?
        </p>
        <p className="text-sm text-[var(--color-text-sub)] mb-6">
          지출을 저장하면 이 항목도 함께 완료돼요.
          {item.price > 0 && <> ({formatAmount(item.price)}원)</>}
        </p>
        {error && <p role="alert" className="mb-2 text-sm text-[var(--color-expense)]">{error}</p>}
        <div className="space-y-2">
          <button
            disabled={saving}
            className="w-full h-12 rounded-xl bg-[var(--color-primary)] text-white text-[15px] font-semibold"
            onClick={handleCreateExpense}
          >
            지출 거래 만들기
          </button>
          <button
            disabled={saving}
            className="w-full h-12 rounded-xl border border-[var(--color-border)] text-[var(--color-text)] text-[15px] font-medium"
            onClick={handleDoneOnly}
          >
            완료만 처리
          </button>
          <button
            disabled={saving}
            className="w-full h-12 rounded-xl text-[var(--color-text-sub)] text-[15px]"
            onClick={onCancel}
          >
            취소
          </button>
        </div>
      </div>
    </div>
  )
}
