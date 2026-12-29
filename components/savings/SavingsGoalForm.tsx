'use client'

import { useState, useLayoutEffect, useRef } from 'react'
import { useLedgerRequest } from '@/lib/use-ledger-request'
import { useStore } from '@/lib/store'
import { parseWonInput, wonInputProps } from '@/lib/won-input'
import SlideUpSheet from '@/components/ui/SlideUpSheet'
import type { SavingsGoal } from '@/lib/types'

interface Props {
  open: boolean
  onClose: () => void
  editing?: SavingsGoal | null
  onReload: (goal: SavingsGoal) => void
  defaultAssetId?: string
}

export default function SavingsGoalForm({ open, onClose, editing, onReload, defaultAssetId }: Props) {
  const request = useLedgerRequest()
  const { assets, savingsGoals, failedLoads, refreshSavingsGoals } = useStore()
  const session = useRef({})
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
      session.current = {}
      setError('')
      setName(editing?.name ?? '')
      setTargetAmount(editing ? String(editing.target_amount) : '')
      setCurrentAmount(editing ? String(editing.current_amount) : '0')
      setTargetDate(editing?.target_date ?? '')
      setAssetId(editing?.asset_id ?? defaultAssetId ?? '')
      setMemo(editing?.memo ?? '')
    }
  }, [open, editing, defaultAssetId])

  const missing = failedLoads.includes('assets') || failedLoads.includes('savingsGoals')
  const savingsAssets = assets.filter(a => a.group_type === 'savings' || a.id === assetId || a.id === editing?.asset_id)
  const removedAsset = !!assetId && !missing && !assets.some(a => a.id === assetId)
  const latest = editing && savingsGoals.find(g => g.id === editing.id)
  // Removing an account clears its link in the same database transaction. Only
  // accept that one change automatically. All other edits need a fresh snapshot.
  const detached = editing?.asset_id && latest?.asset_id === '' && !assets.some(a => a.id === editing.asset_id)
  const stale = editing && (!latest || (Object.keys(editing) as (keyof SavingsGoal)[]).some(key =>
    !(key === 'asset_id' && detached) && editing[key] !== latest[key]))
  const blocked = saving || missing || removedAsset || stale

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!name.trim() || blocked) return
    const target = parseWonInput(targetAmount)
    const current = parseWonInput(currentAmount)
    if (target === null || target < 1 || current === null) {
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
          ...(editing && { previous: detached ? latest : editing }),
          name: name.trim(), target_amount: target, current_amount: current,
          target_date: targetDate, asset_id: assetId, memo: memo.trim(),
        }),
      }, session.current)
      const data = await res.json()
      if (!res.ok || !data?.id || (editing && data.id !== editing.id)) {
        if (res.status === 404 || ['CONFLICT', 'INVALID_TARGET'].includes(data?.error_detail?.code))
          await refreshSavingsGoals()
        setError(res.status < 500 && typeof data?.error === 'string' ? data.error : '목표 저장을 확인하지 못했습니다. 같은 내용으로 다시 시도해 주세요.')
        return
      }
      await refreshSavingsGoals(true)
      onClose()
    } catch {
      setError('저장 결과를 확인하지 못했습니다. 같은 내용으로 다시 시도해 주세요.')
    } finally {
      setSaving(false)
    }
  }

  const inputCls = 'min-w-0 w-full max-w-full border border-[var(--color-border)] rounded-xl px-4 py-3 text-[16px] text-[var(--color-text)] bg-[var(--color-surface)] focus:outline-none focus:border-[var(--color-primary)]'
  const labelCls = 'block text-sm font-medium text-[var(--color-text-sub)] mb-1'

  return (
    <SlideUpSheet open={open} onClose={() => { if (!saving) onClose() }} title={editing ? '목표 수정' : '목표 추가'}>
      <form inert={saving} onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label htmlFor="goal-name" className={labelCls}>목표 이름 *</label>
          <input id="goal-name" className={inputCls} value={name} onChange={e => setName(e.target.value)} placeholder="예: 비상금, 제주도 여행" required />
        </div>
        <div>
          <label htmlFor="goal-target" className={labelCls}>목표 금액 *</label>
          <input id="goal-target" className={inputCls} type="text" inputMode="numeric" {...wonInputProps(targetAmount, setTargetAmount)} placeholder="0" required />
        </div>
        <div>
          <label htmlFor="goal-current" className={labelCls}>현재 금액</label>
          <input id="goal-current" className={inputCls} type="text" inputMode="numeric" {...wonInputProps(currentAmount, setCurrentAmount)} placeholder="0" />
        </div>
        <div>
          <label htmlFor="goal-date" className={labelCls}>목표 날짜</label>
          <input id="goal-date" className={inputCls} type="date" value={targetDate} onChange={e => setTargetDate(e.target.value)} />
        </div>
        <div>
          <label htmlFor="goal-link" className={labelCls}>연결 자산 (선택)</label>
          <select id="goal-link" className={inputCls} value={assetId} onChange={e => { setAssetId(e.target.value); setError('') }}>
            <option value="">연결 안 함</option>
            {removedAsset && <option value={assetId} disabled>삭제된 자산</option>}
            {savingsAssets.map(a => (
              <option key={a.id} value={a.id}>{a.name}{a.visible ? '' : ' · 집계 제외'}</option>
            ))}
          </select>
          {removedAsset ? (
            <p role="alert" className="mt-1 text-sm text-[var(--color-expense)]">선택한 자산이 삭제됐습니다. 연결 안 함 또는 다른 자산을 선택해 주세요.</p>
          ) : assetId && <p className="mt-1 text-xs text-[var(--color-text-sub)]">현재 금액은 직접 입력하며, 연결한 자산의 잔액과 자동으로 동기화되지 않아요.</p>}
        </div>
        <div>
          <label htmlFor="goal-memo" className={labelCls}>메모</label>
          <input id="goal-memo" className={inputCls} value={memo} onChange={e => setMemo(e.target.value)} placeholder="선택 입력" />
        </div>
        {missing ? (
          <div role="alert" className="text-sm">
            목표와 자산을 불러오지 못했습니다. 입력은 유지됩니다.
            <button type="button" className="min-h-11 px-2 text-[var(--color-primary)]" onClick={() => void refreshSavingsGoals()}>다시 시도</button>
          </div>
        ) : stale ? (
          <div role="alert" className="text-sm">
            {latest ? (
              <>
                <p>다른 곳에서 목표를 수정했습니다. 최신값을 불러오면 지금 입력한 내용이 바뀝니다.</p>
                <button type="button" className="min-h-11 font-semibold text-[var(--color-primary)]" onClick={() => onReload(latest)}>최신값 불러오기</button>
              </>
            ) : '다른 곳에서 삭제한 목표입니다. 창을 닫고 목록을 확인해 주세요.'}
          </div>
        ) : error && <p role="alert" className="text-sm text-[var(--color-expense)]">{error}</p>}
        <button
          type="submit"
          disabled={blocked || !name.trim()}
          className="w-full h-14 rounded-xl bg-[var(--color-primary)] text-white text-[16px] font-semibold disabled:opacity-50 mt-2"
        >
          {saving ? '저장 중…' : editing ? '수정 완료' : '추가하기'}
        </button>
      </form>
    </SlideUpSheet>
  )
}
