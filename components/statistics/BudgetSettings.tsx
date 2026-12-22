'use client'

import { useState, useEffect, useMemo } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useStore } from '@/lib/store'
import { getBudgetForMonth, getBudgetChanges, type BudgetDraft } from '@/lib/budget'
import { getCurrentDisplayMonth, getMonthStartDay } from '@/lib/monthStart'
import { useLedgerRequest } from '@/lib/use-ledger-request'
import { formatAmount } from '@/lib/utils'
import Link from 'next/link'
import CatIcon from '@/components/ui/CatIcon'

export default function BudgetSettings() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const { categories, budgets, updateBudgets, ready, failedLoads } = useStore()
  const ledgerRequest = useLedgerRequest()

  const displayMonth = getCurrentDisplayMonth(getMonthStartDay())
  const initYear = Number(searchParams.get('year') || displayMonth.year)
  const initMonth = Number(searchParams.get('month') || displayMonth.month)

  const [year, setYear] = useState(initYear)
  const [month, setMonth] = useState(initMonth)
  const [drafts, setDrafts] = useState<Record<string, Map<string, BudgetDraft>>>({})
  const period = `${year}-${month}`
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [toast, setToast] = useState('')

  function prevMonth() {
    setError('')
    setToast('')
    if (month === 1) { setYear(y => y - 1); setMonth(12) }
    else setMonth(m => m - 1)
  }
  function nextMonth() {
    setError('')
    setToast('')
    if (month === 12) { setYear(y => y + 1); setMonth(1) }
    else setMonth(m => m + 1)
  }

  const expenseCategories = useMemo(
    () => categories.filter(c => c.type === 'expense' && c.visible).sort((a, b) => a.order - b.order),
    [categories]
  )

  const direct = useMemo(() => new Map(budgets
    .filter(b => b.year === year && b.month === month)
    .map(b => [b.category_id, b.amount])), [budgets, year, month])
  const earlier = useMemo(() => budgets.filter(b => b.year !== year || b.month !== month), [budgets, year, month])

  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(''), 2500)
    return () => clearTimeout(timer)
  }, [toast])

  function editAmount(id: string, value: string) {
    setError('')
    setToast('')
    setDrafts(prev => {
      const entries = new Map(prev[period])
      const draft = entries.get(id)
      const previous = draft ? draft.previous : direct.get(id) ?? null
      entries.set(id, { value, previous })
      return { ...prev, [period]: entries }
    })
  }

  async function handleSave() {
    if (saving) return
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
      })
      const result = await res.json()
      if (!res.ok || !result.ok) {
        setError(res.status >= 500 ? '저장 결과를 확인하지 못했습니다. 다시 저장해주세요.' : result.error || '예산을 저장하지 못했습니다.')
        return
      }
      updateBudgets(year, month, changes)
      setDrafts(prev => ({ ...prev, [period]: new Map() }))
      setToast('예산을 저장했습니다')
    } catch {
      setError('저장 결과를 확인하지 못했습니다. 입력을 유지한 채 다시 저장해주세요.')
    } finally {
      setSaving(false)
    }
  }

  if (!ready || failedLoads.includes('categories') || failedLoads.includes('budgets')) return null

  if (expenseCategories.length === 0) {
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
          <button disabled={saving || (year === 2000 && month === 1)} onClick={prevMonth} className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-[var(--color-text-sub)] hover:bg-[var(--color-surface-sub)]" aria-label="이전 달">
            <ChevronLeft size={18} />
          </button>
          <span className="text-[15px] font-semibold text-[var(--color-text)]">{year}년 {month}월</span>
          <button disabled={saving || (year === 2100 && month === 12)} onClick={nextMonth} className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-[var(--color-text-sub)] hover:bg-[var(--color-surface-sub)]" aria-label="다음 달">
            <ChevronRight size={18} />
          </button>
        </div>
      </div>

      <div className="max-w-2xl mx-auto px-4 pt-4 pb-36">
        <p className="mb-3 text-[13px] text-[var(--color-text-sub)]">
          비워 두면 이전 예산을 이어 쓰고, 0을 입력하면 이번 달부터 예산을 0원으로 설정합니다.
        </p>
        <div className="bg-[var(--color-surface)] border border-[var(--color-border)] rounded-2xl shadow-[0px_2px_8px_rgba(0,0,0,0.08)] divide-y divide-[var(--color-border)]">
          {expenseCategories.map(cat => {
            const inputVal = drafts[period]?.get(cat.id)?.value ?? direct.get(cat.id)?.toString() ?? ''
            const fallback = !cat.budget_excluded && !inputVal.trim()
              ? getBudgetForMonth(earlier, cat.id, year, month)
              : 0

            return (
              <div key={cat.id} className="flex items-center gap-3 px-4 py-3">
                <CatIcon icon={cat.icon || 'box'} id={cat.id} size={28} />
                <div className="flex-1 min-w-0">
                  <div className="text-[14px] text-[var(--color-text)]">{cat.name}</div>
                  {fallback > 0 && (
                    <div className="text-[11px] text-[var(--color-text-placeholder)] mt-0.5">
                      이전 달 기준 {formatAmount(fallback)}원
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
                      disabled={saving}
                      value={inputVal}
                      placeholder={fallback > 0 ? formatAmount(fallback) : '0'}
                      onChange={e => editAmount(cat.id, e.target.value)}
                      className="w-32 text-right text-[16px] font-semibold text-[var(--color-text)] bg-[rgba(0,23,51,0.02)] border border-[rgba(2,32,71,0.05)] rounded-xl px-3 py-2 tabular-nums focus:outline-none focus:border-[var(--color-primary)]"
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
        {error && <p role="alert" className="mb-2 text-center text-sm text-[var(--color-expense)]">{error}</p>}
        <button
          onClick={handleSave}
          disabled={saving}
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
