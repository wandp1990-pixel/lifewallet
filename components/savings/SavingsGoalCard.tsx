'use client'

import { useState } from 'react'
import { MoreHorizontal, Trash2, Pencil } from 'lucide-react'
import { useStore } from '@/lib/store'
import { formatAmount } from '@/lib/utils'
import type { SavingsGoal } from '@/lib/types'
import { savingsDayLabel, savingsAmounts, savingsAmountLabel } from '@/lib/savings'

interface Props {
  goal: SavingsGoal
  onEdit: (goal: SavingsGoal) => void
  onDelete: (goal: SavingsGoal) => void
}

export default function SavingsGoalCard({ goal, onEdit, onDelete }: Props) {
  const { assets, failedLoads } = useStore()
  const [menuOpen, setMenuOpen] = useState(false)
  const amounts = savingsAmounts(goal)
  const pct = amounts.progress
  const linkedAsset = assets.find(a => a.id === goal.asset_id)

  return (
    <div className="bg-[var(--color-surface)] border border-[var(--color-border)] rounded-2xl p-4 space-y-3">
      <div className="flex items-start justify-between">
        <div className="flex-1 min-w-0">
          <p className="text-[15px] font-semibold text-[var(--color-text)] truncate">{goal.name}</p>
          <div className="flex flex-wrap items-center gap-2 mt-0.5">
            {goal.target_date && (
              <span className="text-xs text-[var(--color-text-sub)]">{savingsDayLabel(goal.target_date)}</span>
            )}
            {goal.asset_id && (
              <span className="max-w-full break-all rounded-lg bg-[var(--color-primary-subtle)] px-1.5 py-0.5 text-xs text-[var(--color-primary)]">
                {failedLoads.includes('assets') || !linkedAsset
                  ? '연결 자산 확인 필요'
                  : linkedAsset.name + (linkedAsset.visible ? '' : ' · 집계 제외')}
              </span>
            )}
          </div>
        </div>
        <div className="relative">
          <button
            onClick={() => setMenuOpen(!menuOpen)}
            className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-[var(--color-text-sub)] hover:bg-[var(--color-surface-sub)]"
            aria-label="목표 메뉴"
          >
            <MoreHorizontal size={18} />
          </button>
          {menuOpen && (
            <>
              <div className="fixed inset-0 z-10" onClick={() => setMenuOpen(false)} />
              <div className="absolute right-0 top-8 z-20 bg-[var(--color-surface)] border border-[var(--color-border)] rounded-xl shadow-[0px_4px_12px_rgba(0,0,0,0.12)] overflow-hidden min-w-[120px]">
                <button
                  className="flex items-center gap-2 w-full px-4 py-3 text-[14px] text-[var(--color-text)] hover:bg-[var(--color-surface-sub)]"
                  onClick={() => { setMenuOpen(false); onEdit(goal) }}
                >
                  <Pencil size={14} /> 수정
                </button>
                <button
                  className="flex items-center gap-2 w-full px-4 py-3 text-[14px] text-[var(--color-expense)] hover:bg-[var(--color-surface-sub)]"
                  onClick={() => { setMenuOpen(false); onDelete(goal) }}
                >
                  <Trash2 size={14} /> 삭제
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      <div>
        <div className="flex flex-wrap justify-between gap-x-2 text-sm mb-1.5 tabular-nums">
          <span className="font-semibold text-[var(--color-text)]">{formatAmount(goal.current_amount)}원</span>
          <span className="text-[var(--color-text-sub)]">{pct}% / {formatAmount(goal.target_amount)}원</span>
        </div>
        <div className="h-2 rounded-full bg-[var(--color-surface-sub)] overflow-hidden">
          <div
            className="h-full rounded-full bg-[var(--color-primary)] transition-all duration-300"
            style={{ width: `${pct}%` }}
          />
        </div>
        <p className="mt-2 text-xs tabular-nums text-[var(--color-text-sub)]">{savingsAmountLabel(amounts)}</p>
      </div>
    </div>
  )
}
