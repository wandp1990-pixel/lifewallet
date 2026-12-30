'use client'

import { useState } from 'react'
import { MoreHorizontal, Trash2, Pencil, Check } from 'lucide-react'
import { useWishlistMutation } from './useWishlistMutation'
import { formatAmount } from '@/lib/utils'
import WishlistCompleteDialog from './WishlistCompleteDialog'
import type { WishlistItem } from '@/lib/types'

const PRIORITY_LABELS = { 1: '높음', 2: '보통', 3: '낮음' }
const PRIORITY_COLORS = { 1: 'text-[var(--color-expense)]', 2: 'text-[var(--color-warning)]', 3: 'text-[var(--color-text-sub)]' }

interface Props {
  item: WishlistItem
  onEdit: (item: WishlistItem) => void
}

export default function WishlistItemRow({ item, onEdit }: Props) {
  const { save, saving, error, setError } = useWishlistMutation()
  const [menuOpen, setMenuOpen] = useState(false)
  const [dialog, setDialog] = useState<{ action: 'complete' | 'undo' | 'delete'; item: WishlistItem } | null>(null)
  const changed = !!dialog && dialog.item.revision !== item.revision

  function openDialog(action: 'complete' | 'undo' | 'delete') {
    setMenuOpen(false)
    setError('')
    setDialog({ action, item })
  }

  async function confirmAction() {
    if (!dialog || saving || changed) return
    const ok = dialog.action === 'undo'
      ? await save('PATCH', dialog.item, { is_done: false })
      : await save('DELETE', dialog.item)
    if (ok) setDialog(null)
  }

  return (
    <>
      <div inert={!!dialog} className={`flex items-center gap-3 p-4 bg-[var(--color-surface)] border border-[var(--color-border)] rounded-2xl ${item.is_done ? 'opacity-60' : ''}`}>
        {/* 완료 토글 */}
        <button
          onClick={() => openDialog(item.is_done ? 'undo' : 'complete')}
          disabled={saving}
          aria-label={`${item.name} ${item.is_done ? '완료 취소' : '완료'}`}
          className={`w-6 h-6 rounded-full border-2 flex items-center justify-center flex-shrink-0 transition-colors ${item.is_done ? 'bg-[var(--color-primary)] border-[var(--color-primary)]' : 'border-[var(--color-border-strong)]'}`}
        >
          {item.is_done && <Check size={13} className="text-white" strokeWidth={3} />}
        </button>

        {/* 내용 */}
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <p className={`break-all text-[15px] font-medium text-[var(--color-text)] ${item.is_done ? 'line-through text-[var(--color-text-sub)]' : ''}`}>
              {item.name}
            </p>
            <span className="text-xs text-[var(--color-text-sub)] bg-[var(--color-surface-sub)] px-1.5 py-0.5 rounded-full">
              {item.type === 'wish' ? '위시' : '경조사'}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-0.5">
            {item.price > 0 && (
              <span className="break-all text-sm font-semibold text-[var(--color-text-body)] tabular-nums">{formatAmount(item.price)}원</span>
            )}
            <span className={`text-xs font-medium ${PRIORITY_COLORS[item.priority]}`}>{PRIORITY_LABELS[item.priority]}</span>
            {item.target_date && (
              <span className="text-xs text-[var(--color-text-sub)]">{item.target_date}</span>
            )}
          </div>
        </div>

        {/* 더보기 메뉴 */}
        <div className="relative">
          <button
            onClick={() => setMenuOpen(!menuOpen)}
            className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-[var(--color-text-sub)] hover:bg-[var(--color-surface-sub)]"
            aria-label="항목 메뉴"
          >
            <MoreHorizontal size={18} />
          </button>
          {menuOpen && (
            <>
              <div className="fixed inset-0 z-10" onClick={() => setMenuOpen(false)} />
              <div className="absolute right-0 top-8 z-20 bg-[var(--color-surface)] border border-[var(--color-border)] rounded-xl shadow-[0px_4px_12px_rgba(0,0,0,0.12)] overflow-hidden min-w-[120px]">
                <button
                  className="flex items-center gap-2 w-full px-4 py-3 text-[14px] text-[var(--color-text)] hover:bg-[var(--color-surface-sub)]"
                  onClick={() => { setMenuOpen(false); onEdit(item) }}
                >
                  <Pencil size={14} /> 수정
                </button>
                <button
                  className="flex items-center gap-2 w-full px-4 py-3 text-[14px] text-[var(--color-expense)] hover:bg-[var(--color-surface-sub)]"
                  onClick={() => openDialog('delete')}
                >
                  <Trash2 size={14} /> 삭제
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      {dialog && dialog.action !== 'complete' && (
        <div role="alertdialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
          <div className="bg-[var(--color-surface)] rounded-2xl p-6 mx-4 max-w-sm w-full shadow-[0px_8px_24px_rgba(0,0,0,0.16)]">
            <p className="text-[16px] font-semibold text-[var(--color-text)] mb-2">
              {dialog.action === 'undo' ? '완료를 취소할까요?' : '항목을 삭제할까요?'}
            </p>
            <p className="break-all text-sm text-[var(--color-text-sub)] mb-6">
              ‘{dialog.item.name}’{dialog.action === 'undo' ? ' 항목을 미완료로 돌립니다.' : ' 항목을 삭제합니다.'} 이미 기록한 지출과 자산 잔액은 그대로 유지됩니다.
            </p>
            {(changed || error) && <p role="alert" className="mb-2 text-sm text-[var(--color-expense)]">
              {changed ? '항목이 변경됐습니다. 창을 닫고 다시 확인해주세요.' : error}
            </p>}
            <div className="flex gap-3">
              <button
                className="flex-1 h-12 rounded-xl border border-[var(--color-border)] text-[var(--color-text)] text-[15px] font-medium"
                disabled={saving}
                onClick={() => setDialog(null)}
              >취소</button>
              <button
                className="flex-1 h-12 rounded-xl bg-[var(--color-expense)] text-white text-[15px] font-semibold disabled:opacity-50"
                disabled={saving || changed}
                onClick={confirmAction}
              >{dialog.action === 'undo' ? '완료 취소' : '삭제'}</button>
            </div>
          </div>
        </div>
      )}

      {dialog?.action === 'complete' && (
        <WishlistCompleteDialog
          item={dialog.item}
          changed={changed}
          onConfirmDone={() => setDialog(null)}
          onCancel={() => setDialog(null)}
        />
      )}
    </>
  )
}
