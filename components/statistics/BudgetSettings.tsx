'use client'

import { useState, useEffect, useMemo } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useStore } from '@/lib/store'
import { BUDGET_CARRY_MONTHS, budgetBaseline, budgetConflict, getBudgetChanges, matchesBudget, type BudgetDraft } from '@/lib/budget'
import { getMonthRange } from '@/lib/monthStart'
import { useLedgerMonth } from '@/lib/use-ledger-month'
import { useLedgerRequest } from '@/lib/use-ledger-request'
import { formatAmount } from '@/lib/utils'
import { formatWonInput } from '@/lib/won-input'
import Link from 'next/link'
import CatIcon from '@/components/ui/CatIcon'

type Draft = BudgetDraft & { name: string }

export default function BudgetSettings() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const { categories, budgets, refreshBudgets, ready, failedLoads } = useStore()
  const ledgerRequest = useLedgerRequest()

  const current = useLedgerMonth()
  const [selected, setSelected] = useState(() => {
    const year = Number(searchParams.get('year'))
    const month = Number(searchParams.get('month'))
    return Number.isInteger(year) && year >= 2000 && year <= 2100 &&
      Number.isInteger(month) && month >= 1 && month <= 12 ? { year, month } : null
  })
  const { year, month } = selected ?? current
  const [drafts, setDrafts] = useState<Record<string, Map<string, Draft>>>({})
  const period = `${year}-${month}`
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState<{ period: string; before: typeof budgets } | null>(null)
  const [toast, setToast] = useState('')

  function navigate(delta: -1 | 1) {
    setError('')
    setToast('')
    const next = new Date(year, month - 1 + delta, 1)
    setSelected({ year: next.getFullYear(), month: next.getMonth() + 1 })
  }

  const expenseCategories = useMemo(
    () => categories.filter(c => c.type === 'expense' && c.visible).sort((a, b) => a.order - b.order),
    [categories]
  )

  const baseline = useMemo(() => new Map(expenseCategories.filter(c => !c.budget_excluded)
    .map(c => [c.id, budgetBaseline(budgets, c.id, year, month)])), [expenseCategories, budgets, year, month])
  const conflicts = [...(drafts[period] ?? [])].filter(([id, draft]) => {
    const latest = baseline.get(id)
    return !latest || budgetConflict(draft, latest)
  })
  const missing = failedLoads.includes('categories') || failedLoads.includes('budgets')
  const blocked = saving || missing || !!saved || conflicts.length > 0

  // After an acknowledged write, a failed read is retried by the store. Keep the
  // submitted amounts visible until then, but never send the write a second time.
  useEffect(() => {
    if (!saved || missing || saved.before === budgets) return
    setDrafts(prev => ({ ...prev, [saved.period]: new Map() }))
    setSaved(null)
    if (saved.period === period) setToast('최신 예산을 불러왔습니다')
  }, [saved, budgets, missing, period])

  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(''), 2500)
    return () => clearTimeout(timer)
  }, [toast])

  function editAmount(id: string, name: string, value: string | null, rebase = false) {
    setError('')
    setToast('')
    // Keep an in-progress edit on its original month if another tab changes the cutoff.
    if (!selected) setSelected({ year, month })
    setDrafts(prev => {
      const entries = new Map(prev[period])
      const latest = baseline.get(id)
      if (!latest || value === null || matchesBudget(value, latest.previous)) {
        entries.delete(id)
      } else {
        const prior = entries.get(id)
        const original = rebase || !prior || matchesBudget(prior.value, latest.previous) ? latest : prior
        entries.set(id, { ...original, name, value })
      }
      return { ...prev, [period]: entries }
    })
  }

  async function handleSave() {
    if (blocked) return
    setError('')
    setToast('')
    let changes
    try {
      changes = getBudgetChanges(drafts[period] ?? new Map())
    } catch (err) {
      setError(err instanceof Error ? err.message : '예산 금액을 확인해주세요.')
      return
    }
    if (!changes.length) {
      setToast('변경된 예산이 없습니다')
      return
    }

    setSaving(true)
    try {
      const res = await ledgerRequest('/api/budget', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ year, month, changes }),
      }, drafts[period])
      const result = await res.json()
      if (!res.ok || !result.ok) {
        if (res.status >= 500) throw new Error()
        if (['CONFLICT', 'INVALID_TARGET'].includes(result.error_detail?.code)) await refreshBudgets()
        setError(result.error || '예산을 저장하지 못했습니다.')
        return
      }

      // A repeated request can replay an earlier receipt after a second tab has saved.
      const latest = await refreshBudgets(true)
      if (!latest) {
        setSaved({ period, before: budgets })
        return
      }
      const changedAgain = changes.some(({ category_id: id, amount, previousFallback }) => {
        const saved = budgetBaseline(latest.budgets, id, year, month)
        return saved.previous !== amount || (amount === null && saved.previousFallback !== previousFallback) ||
          !latest.categories.some(c => c.id === id && c.type === 'expense' && c.visible && !c.budget_excluded)
      })
      setDrafts(prev => ({ ...prev, [period]: new Map() }))
      if (changedAgain) setError('저장 후 다른 곳에서 변경된 최신 예산을 표시합니다.')
      else setToast('예산을 저장했습니다')
    } catch {
      await refreshBudgets(true)
      setError('저장 결과를 확인하지 못했습니다. 입력을 확인한 뒤 다시 저장해주세요.')
    } finally {
      setSaving(false)
    }
  }

  if (!ready || current.monthStartDay === null || (missing && !drafts[period]?.size)) return null
  const range = getMonthRange(year, month, current.monthStartDay)

  if (expenseCategories.length === 0 && !conflicts.length) {
    return (
      <div className="flex flex-col items-center justify-center py-20 gap-4 text-[var(--color-text-sub)]">
        <p className="text-[15px]">지출 카테고리가 없습니다</p>
        <Link
          href="/settings/categories/expense"
          className="px-5 py-2.5 rounded-xl text-[14px] font-semibold text-[var(--color-primary)] border border-[var(--color-primary)]"
        >
          카테고리 관리로 이동
        </Link>
      </div>
    )
  }

  return (
    <div className="min-h-full bg-[var(--color-surface)]">
      {/* 헤더 */}
      <div className="sticky top-0 z-10 bg-[var(--color-surface)] border-b border-[var(--color-border)]">
        <div className="flex items-center gap-3 px-4 py-3">
          <button onClick={() => router.back()} className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-[var(--color-text-sub)] hover:bg-[var(--color-surface-sub)]" aria-label="뒤로">
            <ChevronLeft size={20} />
          </button>
          <h1 className="text-[16px] font-semibold text-[var(--color-text)] flex-1">예산 설정</h1>
        </div>
        <div className="flex items-center justify-center gap-4 pb-3">
          <button disabled={saving || !!saved || (year === 2000 && month === 1)} onClick={() => navigate(-1)} className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-[var(--color-text-sub)] hover:bg-[var(--color-surface-sub)]" aria-label="이전 달">
            <ChevronLeft size={18} />
          </button>
          <div className="text-center">
            <p className="text-[15px] font-semibold text-[var(--color-text)]">{year}년 {month}월</p>
            {current.monthStartDay > 1 && (
              <p className="text-xs tabular-nums text-[var(--color-text-sub)]">{range.from} ~ {range.to}</p>
            )}
          </div>
          <button disabled={saving || !!saved || (year === 2100 && month === 12)} onClick={() => navigate(1)} className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-[var(--color-text-sub)] hover:bg-[var(--color-surface-sub)]" aria-label="다음 달">
            <ChevronRight size={18} />
          </button>
        </div>
      </div>

      <div className="max-w-2xl mx-auto px-4 pt-4 pb-36">
        <p className="mb-3 text-[13px] text-[var(--color-text-sub)]">
          빈칸은 지난 {BUDGET_CARRY_MONTHS}개월 중 가장 최근 예산을 이어 씁니다. 0을 입력하면 이번 달부터 한도가 0원이 됩니다.
        </p>
        {!missing && !saved && conflicts.map(([id, draft]) => {
          const latest = baseline.get(id)
          const fallback = latest?.previousFallback
          const inherited = fallback == null ? '없음' : formatAmount(fallback) + '원'
          return (
            <div key={id} role="alert" className="mb-3 rounded-xl bg-[var(--color-surface-sub)] px-3 py-2 text-sm break-words">
              <p className="font-semibold">{draft.name} · {latest ? '다른 곳에서 예산이 변경됐습니다' : '더 이상 예산 대상이 아닙니다'}</p>
              <p className="mt-1 break-all">내 입력 {draft.value.trim() ? formatWonInput(draft.value) + '원' : '빈칸'}</p>
              {latest && <p>최신값 {latest.previous === null ? '빈칸' : formatAmount(latest.previous) + '원'} · 이월 {inherited}</p>}
              <div className="flex flex-wrap gap-x-5 font-semibold text-[var(--color-primary)]">
                <button disabled={saving} className="min-h-11" onClick={() => editAmount(id, draft.name, null)}>
                  {latest ? '최신값 적용' : '이 항목 입력 취소'}
                </button>
                {latest && (
                  <button disabled={saving} className="min-h-11" onClick={() => editAmount(id, draft.name, draft.value, true)}>
                    내 입력 유지
                  </button>
                )}
              </div>
            </div>
          )
        })}
        <div className="bg-[var(--color-surface)] border border-[var(--color-border)] rounded-2xl shadow-[0px_2px_8px_rgba(0,0,0,0.08)] divide-y divide-[var(--color-border)]">
          {expenseCategories.map(cat => {
            const entry = baseline.get(cat.id)
            const inputVal = drafts[period]?.get(cat.id)?.value ?? entry?.previous?.toString() ?? ''
            const fallback = !inputVal.trim() ? entry?.previousFallback : null

            return (
              <div key={cat.id} className="flex items-center gap-3 px-4 py-3">
                <CatIcon icon={cat.icon || 'box'} id={cat.id} size={28} />
                <div className="flex-1 min-w-0">
                  <div className="break-all text-[14px] text-[var(--color-text)]">{cat.name}</div>
                  {fallback != null && (
                    <div className="text-[11px] text-[var(--color-text-placeholder)] mt-0.5">
                      이월 <span className="break-all">{formatAmount(fallback)}원</span>
                    </div>
                  )}
                </div>
                {cat.budget_excluded ? (
                  <span className="shrink-0 rounded-lg bg-[var(--color-surface-sub)] px-3 py-1.5 text-[12px] font-medium text-[var(--color-text-sub)]">
                    예산 비대상
                  </span>
                ) : (
                  <div className="flex items-center gap-1">
                    <input
                      type="text"
                      inputMode="numeric"
                      aria-label={`${cat.name} 예산`}
                      disabled={saving || missing || !!saved}
                      value={inputVal}
                      placeholder={fallback != null ? formatAmount(fallback) : '0'}
                      onChange={e => editAmount(cat.id, cat.name, e.target.value)}
                      className="w-28 min-[360px]:w-32 text-right text-[16px] font-semibold text-[var(--color-text)] bg-[rgba(0,23,51,0.02)] border border-[rgba(2,32,71,0.05)] rounded-xl px-3 py-2 tabular-nums focus:outline-none focus:border-[var(--color-primary)]"
                    />
                    <span className="text-[13px] text-[var(--color-text-sub)]">원</span>
                  </div>
                )}
              </div>
            )
          })}
        </div>

        <div className="mt-4 text-center">
          <Link
            href="/settings/categories/expense"
            className="text-[13px] text-[var(--color-primary)]"
          >
            + 지출 카테고리 추가
          </Link>
        </div>
      </div>

      {/* 저장 버튼 */}
      <div className="fixed left-0 right-0 px-4 pt-3 pb-4 bg-[var(--color-surface)] border-t border-[var(--color-border)]" style={{ bottom: 'var(--bottom-nav-total)' }}>
        {saved ? (
          <p role="status" className="mb-2 text-center text-sm">저장 후 최신 예산을 확인하고 있습니다.</p>
        ) : (error || conflicts.length > 0) && (
          <p role="alert" className="mb-2 text-center text-sm text-[var(--color-expense)]">
            {conflicts.length ? '위에서 변경된 예산을 확인해주세요.' : error}
          </p>
        )}
        <button
          onClick={handleSave}
          disabled={blocked}
          className="w-full max-w-2xl mx-auto block py-4 rounded-2xl text-[16px] font-semibold text-white bg-[var(--color-primary)] hover:bg-[var(--color-primary-hover)] disabled:opacity-50 transition-colors"
        >
          {saving ? '저장 중…' : '저장'}
        </button>
      </div>

      {/* 토스트 */}
      {toast && (
        <div role="status" className="fixed left-1/2 -translate-x-1/2 bg-[var(--color-text)] text-[var(--color-surface)] text-[14px] font-medium px-4 py-3 rounded-xl shadow-e3 z-50 whitespace-nowrap" style={{ bottom: 'calc(var(--bottom-nav-total) + 80px)' }}>
          {toast}
        </div>
      )}
    </div>
  )
}
