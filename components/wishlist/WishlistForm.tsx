'use client'

import { useState } from 'react'
import { useStore } from '@/lib/store'
import { parseWonInput, wonInputProps } from '@/lib/won-input'
import { useWishlistMutation } from './useWishlistMutation'
import SlideUpSheet from '@/components/ui/SlideUpSheet'
import type { WishlistItem } from '@/lib/types'

interface Props {
  onClose: () => void
  onReload: (item: WishlistItem) => void
  editing?: WishlistItem | null
}

export default function WishlistForm({ onClose, editing, onReload }: Props) {
  const { save, saving, error, setError } = useWishlistMutation()
  const { wishlist, failedLoads, refreshWishlist } = useStore()
  const [name, setName] = useState(editing?.name ?? '')
  const [type, setType] = useState<'wish' | 'event'>(editing?.type ?? 'wish')
  const [price, setPrice] = useState(editing?.price ? String(editing.price) : '')
  const [priority, setPriority] = useState<1 | 2 | 3>(editing?.priority ?? 2)
  const [targetDate, setTargetDate] = useState(editing?.target_date ?? '')
  const [memo, setMemo] = useState(editing?.memo ?? '')
  const unavailable = failedLoads.includes('wishlist')
  const latest = editing && wishlist.find(row => row.id === editing.id)
  const stale = !!editing && latest?.revision !== editing.revision
  const blocked = saving || unavailable || stale || !name.trim()

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (blocked) return
    const amount = parseWonInput(price)
    if (amount === null) {
      setError('가격은 0원 이상 100조 원 이하의 정수로 입력해주세요.')
      return
    }
    const ok = await save(editing ? 'PATCH' : 'POST', editing, {
      type, name: name.trim(), price: amount,
      priority, target_date: targetDate, memo: memo.trim(),
    })
    if (ok) onClose()
  }

  const inputCls = 'w-full border border-[var(--color-border)] rounded-xl px-4 py-3 text-[16px] text-[var(--color-text)] bg-[var(--color-surface)] focus:outline-none focus:border-[var(--color-primary)]'
  const labelCls = 'block text-sm font-medium text-[var(--color-text-sub)] mb-1'

  return (
    <SlideUpSheet open onClose={() => { if (!saving) onClose() }} title={editing ? '항목 수정' : '항목 추가'}>
      <form inert={saving} onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label className={labelCls}>이름 *</label>
          <input className={inputCls} value={name} onChange={e => setName(e.target.value)} placeholder="예: 에어팟, 결혼 선물" required />
        </div>
        <div>
          <label className={labelCls}>타입</label>
          <div className="flex gap-2">
            {(['wish', 'event'] as const).map(t => (
              <button
                key={t}
                type="button"
                onClick={() => setType(t)}
                className={`flex-1 h-10 rounded-xl text-sm font-medium border transition-colors ${type === t ? 'bg-[var(--color-primary)] text-white border-[var(--color-primary)]' : 'bg-[var(--color-surface)] text-[var(--color-text-body)] border-[var(--color-border)]'}`}
              >
                {t === 'wish' ? '위시' : '경조사'}
              </button>
            ))}
          </div>
        </div>
        <div>
          <label className={labelCls}>가격</label>
          <input className={inputCls} type="text" inputMode="numeric" {...wonInputProps(price, setPrice)} placeholder="0" />
        </div>
        <div>
          <label className={labelCls}>우선순위</label>
          <div className="flex gap-2">
            {([1, 2, 3] as const).map(p => {
              const labels = { 1: '높음', 2: '보통', 3: '낮음' }
              return (
                <button
                  key={p}
                  type="button"
                  onClick={() => setPriority(p)}
                  className={`flex-1 h-10 rounded-xl text-sm font-medium border transition-colors ${priority === p ? 'bg-[var(--color-primary)] text-white border-[var(--color-primary)]' : 'bg-[var(--color-surface)] text-[var(--color-text-body)] border-[var(--color-border)]'}`}
                >
                  {labels[p]}
                </button>
              )
            })}
          </div>
        </div>
        <div>
          <label className={labelCls}>목표일</label>
          <input className={inputCls} type="date" value={targetDate} onChange={e => setTargetDate(e.target.value)} />
        </div>
        <div>
          <label className={labelCls}>메모</label>
          <input className={inputCls} value={memo} onChange={e => setMemo(e.target.value)} placeholder="선택 입력" />
        </div>
        {unavailable ? (
          <div role="alert" className="text-sm">
            위시리스트를 불러오지 못했습니다. 입력은 유지됩니다.
            <button type="button" className="min-h-11 px-2 text-[var(--color-primary)]" onClick={() => void refreshWishlist()}>다시 시도</button>
          </div>
        ) : stale ? (
          <div role="alert" className="text-sm">
            {latest ? (
              <>
                <p>다른 곳에서 항목이 변경됐습니다. 최신값을 불러오면 지금 입력한 내용이 바뀝니다.</p>
                <button type="button" className="min-h-11 font-semibold text-[var(--color-primary)]" onClick={() => onReload(latest)}>최신값 불러오기</button>
              </>
            ) : '다른 곳에서 삭제한 항목입니다. 창을 닫고 목록을 확인해주세요.'}
          </div>
        ) : error && <p role="alert" className="text-sm text-[var(--color-expense)]">{error}</p>}
        <button
          type="submit"
          disabled={blocked}
          className="w-full h-14 rounded-xl bg-[var(--color-primary)] text-white text-[16px] font-semibold disabled:opacity-50 mt-2"
        >
          {saving ? '저장 중…' : editing ? '수정 완료' : '추가하기'}
        </button>
      </form>
    </SlideUpSheet>
  )
}
