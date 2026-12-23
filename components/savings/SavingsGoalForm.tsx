'use client'

import { useState, useLayoutEffect } from 'react'
import { useLedgerRequest } from '@/lib/use-ledger-request'
import { useStore } from '@/lib/store'
import SlideUpSheet from '@/components/ui/SlideUpSheet'
import type { SavingsGoal } from '@/lib/types'

interface Props {
  open: boolean
  onClose: () => void
  editing?: SavingsGoal | null
  defaultAssetId?: string
}

export default function SavingsGoalForm({ open, onClose, editing, defaultAssetId }: Props) {
  const request = useLedgerRequest()
  const { assets, addSavingsGoal, updateSavingsGoal, refreshSavingsGoals } = useStore()
  const [name, setName] = useState('')
  const [targetAmount, setTargetAmount] = useState('')
  const [currentAmount, setCurrentAmount] = useState('')
  const [targetDate, setTargetDate] = useState('')
  const [assetId, setAssetId] = useState('')
  const [memo, setMemo] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  // 다시 열 때 이전 편집값과 최신 목표가 한 프레임이라도 섞이지 않도록 한다.
  useLayoutEffect(() => {
    if (open) {
      setError('')
      setName(editing?.name ?? '')
      setTargetAmount(editing ? String(editing.target_amount) : '')
      setCurrentAmount(editing ? String(editing.current_amount) : '0')
      setTargetDate(editing?.target_date ?? '')
      setAssetId(editing?.asset_id ?? defaultAssetId ?? '')
      setMemo(editing?.memo ?? '')
    }
  }, [open, editing, defaultAssetId])

  const savingsAssets = assets.filter(a => a.group_type === 'savings' || a.id === assetId)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!name.trim() || saving) return
    const target = Number(targetAmount)
    const current = Number(currentAmount)
    if (!Number.isSafeInteger(target) || target < 1 || !Number.isSafeInteger(current) || current < 0) {
      setError('목표 금액은 1원 이상, 현재 금액은 0원 이상으로 입력해 주세요.')
      return
    }
    setError('')
    setSaving(true)
    try {
      const res = await request(editing ? `/api/savings/${encodeURIComponent(editing.id)}` : '/api/savings', {
        method: editing ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(editing && { previous: editing }),
          name: name.trim(), target_amount: target, current_amount: current,
          target_date: targetDate, asset_id: assetId, memo: memo.trim(),
        }),
      })
      const data = await res.json()
      if (!res.ok || !data?.id || (editing && data.id !== editing.id)) {
        if (res.status === 404 || data?.error_detail?.code === 'CONFLICT') void refreshSavingsGoals()
        setError(res.status < 500 && typeof data?.error === 'string' ? data.error : '목표 저장을 확인하지 못했습니다. 같은 내용으로 다시 시도해 주세요.')
        return
      }
      if (editing) updateSavingsGoal(data)
      else addSavingsGoal(data)
      onClose()
    } catch {
      setError('저장 결과를 확인하지 못했습니다. 같은 내용으로 다시 시도해 주세요.')
    } finally {
      setSaving(false)
    }
  }

  const inputCls = 'w-full border border-[var(--color-border)] rounded-xl px-4 py-3 text-[16px] text-[var(--color-text)] bg-[var(--color-surface)] focus:outline-none focus:border-[var(--color-primary)]'
  const labelCls = 'block text-sm font-medium text-[var(--color-text-sub)] mb-1'

  return (
    <SlideUpSheet open={open} onClose={() => { if (!saving) onClose() }} title={editing ? '목표 수정' : '목표 추가'}>
      <form inert={saving} onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label className={labelCls}>목표 이름 *</label>
          <input className={inputCls} value={name} onChange={e => setName(e.target.value)} placeholder="예: 비상금, 제주도 여행" required />
        </div>
        <div>
          <label className={labelCls}>목표 금액 *</label>
          <input className={inputCls} type="text" inputMode="numeric" pattern="[0-9]*" value={targetAmount} onChange={e => setTargetAmount(e.target.value)} placeholder="0" required />
        </div>
        <div>
          <label className={labelCls}>현재 금액</label>
          <input className={inputCls} type="text" inputMode="numeric" pattern="[0-9]*" value={currentAmount} onChange={e => setCurrentAmount(e.target.value)} placeholder="0" />
        </div>
        <div>
          <label className={labelCls}>목표 날짜</label>
          <input className={inputCls} type="date" value={targetDate} onChange={e => setTargetDate(e.target.value)} />
        </div>
        <div>
          <label className={labelCls}>연결 자산 (선택)</label>
          <select className={inputCls} value={assetId} onChange={e => setAssetId(e.target.value)}>
            <option value="">연결 안 함</option>
            {savingsAssets.map(a => (
              <option key={a.id} value={a.id}>{a.name}</option>
            ))}
          </select>
          {assetId && <p className="mt-1 text-xs text-[var(--color-text-sub)]">현재 금액은 직접 입력하며, 연결한 자산의 잔액과 자동으로 동기화되지 않아요.</p>}
        </div>
        <div>
          <label className={labelCls}>메모</label>
          <input className={inputCls} value={memo} onChange={e => setMemo(e.target.value)} placeholder="선택 입력" />
        </div>
        {error && <p role="alert" className="text-sm text-[var(--color-expense)]">{error}</p>}
        <button
          type="submit"
          disabled={saving || !name.trim()}
          className="w-full h-14 rounded-xl bg-[var(--color-primary)] text-white text-[16px] font-semibold disabled:opacity-50 mt-2"
        >
          {saving ? '저장 중…' : editing ? '수정 완료' : '추가하기'}
        </button>
      </form>
    </SlideUpSheet>
  )
}
