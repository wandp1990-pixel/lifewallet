'use client'

import { getBudgetSummary, getBudgetPace } from '@/lib/budget'
import { categoryColor } from '@/lib/colors'
import { formatAmount } from '@/lib/utils'
import BudgetTodayMarker from '@/components/ui/BudgetTodayMarker'

interface Props {
  summary: ReturnType<typeof getBudgetSummary>
  year: number
  month: number
  monthStartDay: number
}

export default function BudgetProgress({ summary, year, month, monthStartDay }: Props) {
  const { rows: allRows, totalBudget, trackedExpense } = summary
  const rows = allRows.filter(r => r.spent > 0 || r.hasBudget)
  const pace = getBudgetPace(totalBudget, trackedExpense, year, month, monthStartDay)
  const totalPct = Math.min(100, Math.round(pace.spendPct))
  const isFast = pace.isCurrentPeriod && pace.spendPct > pace.dayPct + 5

  if (!rows.some(r => r.hasBudget)) {
    return (
      <div className="bg-[var(--color-surface)] border border-[var(--color-border)] rounded-2xl p-4">
        <p className="text-sm font-semibold text-[var(--color-text)] mb-4">소비 예산 진행 상황</p>
        <p className="text-sm text-center text-[var(--color-text-sub)] py-4">소비 예산이 설정되지 않았습니다</p>
      </div>
    )
  }

  return (
    <div className="bg-[var(--color-surface)] border border-[var(--color-border)] rounded-2xl p-4">
      <p className="text-sm font-semibold text-[var(--color-text)] mb-4">소비 예산 진행 상황</p>
      <p className={`mb-3 text-sm font-semibold tabular-nums ${pace.remaining < 0 ? 'text-[var(--color-expense)]' : 'text-[var(--color-text)]'}`}>
        {pace.remaining < 0 ? '초과' : '잔여'} {formatAmount(pace.remaining)}원
      </p>
      {totalBudget > 0 && (
        <div className="mb-4 rounded-xl bg-[var(--color-surface-sub)] px-3 py-3">
          <div className="flex justify-between text-[12px] text-[var(--color-text-sub)] mb-2">
            <span>월 진행 {pace.dayPct.toFixed(0)}%</span>
            <span className={isFast ? 'text-[var(--color-expense)]' : 'text-[var(--color-primary)]'}>
              예산 {pace.spendPct.toFixed(0)}% 소진
            </span>
          </div>
          <div className="relative pt-7">
            {pace.isCurrentPeriod && (
              <BudgetTodayMarker dayPct={pace.dayPct} clampedDayPct={pace.clampedDayPct} label />
            )}
            <div className="h-2 rounded-full bg-[var(--color-border)] overflow-hidden">
              <div
                className="h-full rounded-full transition-all"
                style={{
                  width: `${totalPct}%`,
                  backgroundColor: pace.spendPct >= 100 ? 'var(--color-expense)' : isFast ? 'var(--color-warning)' : 'var(--color-primary)',
                }}
              />
            </div>
          </div>
          <div className="mt-2 flex justify-between text-[11px] text-[var(--color-text-sub)] tabular-nums">
            <span>{formatAmount(trackedExpense)} / {formatAmount(totalBudget)}원</span>
            {pace.isCurrentPeriod && <span>월말 예상 {formatAmount(pace.projectedSpend)}원</span>}
          </div>
        </div>
      )}
      <div className="space-y-3">
        {rows.map(({ cat, spent: used, budget, hasBudget, pct, over }) => (
          <div key={cat.id}>
            <div className="flex items-center gap-2 mb-1">
              <div className="w-2 h-2 rounded-full" style={{ backgroundColor: categoryColor(cat.id) }} />
              <span className="text-xs text-[var(--color-text-body)] flex-1">{cat.name}</span>
              <span className={`text-xs font-medium tabular-nums ${over ? 'text-[var(--color-expense)]' : 'text-[var(--color-text-sub)]'}`}>
                {over ? `초과 ${formatAmount(used - budget)}원` : hasBudget ? `잔여 ${formatAmount(budget - used)}원` : '예산 미설정'}
              </span>
            </div>
            <div className="relative">
              {budget > 0 && pace.isCurrentPeriod && (
                <BudgetTodayMarker dayPct={pace.dayPct} clampedDayPct={pace.clampedDayPct} />
              )}
              <div className="h-1.5 rounded-full bg-[var(--color-surface-sub)] overflow-hidden">
                <div
                  className="h-full rounded-full transition-all"
                  style={{
                    width: `${pct}%`,
                    backgroundColor: over ? 'var(--color-expense)' : categoryColor(cat.id),
                  }}
                />
              </div>
            </div>
            <p className="text-[10px] text-[var(--color-text-sub)] mt-0.5 text-right tabular-nums">
              {formatAmount(used)}원 사용{hasBudget && ` / 예산 ${formatAmount(budget)}원`}
            </p>
          </div>
        ))}
      </div>
    </div>
  )
}
