'use client'

import { useState, useEffect, useMemo } from 'react'
import useSWR from 'swr'
import Link from 'next/link'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { PieChart, Pie, Cell, Tooltip, ResponsiveContainer } from 'recharts'
import { categoryBreakdown, contentBreakdown, statisticsPeriod, type StatType, type ContentPeriod } from '@/lib/statistics'
import { useStore } from '@/lib/store'
import type { Transaction, Category } from '@/lib/types'
import { getBudgetSummary, getBudgetPace } from '@/lib/budget'
import { categoryColor } from '@/lib/colors'
import { formatAmount } from '@/lib/utils'
import CatIcon from '@/components/ui/CatIcon'
import BudgetTodayMarker from '@/components/ui/BudgetTodayMarker'
import { getCurrentDisplayMonth, getMonthStartDay } from '@/lib/monthStart'
import { fetcher } from '@/lib/fetcher'

type StatView = 'category' | 'budget' | 'content'

const VIEW_LABELS: Record<StatView, string> = {
  category: '카테고리별',
  budget: '예산',
  content: '내용별',
}

export default function StatisticsView() {
  const { categories, budgets, ready, failedLoads } = useStore()

  const now = new Date()
  const [year, setYear] = useState(now.getFullYear())
  const [month, setMonth] = useState(now.getMonth() + 1)
  const [monthStartDay, setMonthStartDay] = useState<number | null>(null)
  const [view, setView] = useState<StatView>('category')
  const [categoryType, setCategoryType] = useState<StatType>('expense')
  const [contentType, setContentType] = useState<StatType>('expense')
  const [contentPeriod, setContentPeriod] = useState<ContentPeriod>('month')

  useEffect(() => {
    const startDay = getMonthStartDay()
    const displayMonth = getCurrentDisplayMonth(startDay)
    setMonthStartDay(startDay)
    setYear(displayMonth.year)
    setMonth(displayMonth.month)
  }, [])

  const showYear = view === 'content' && contentPeriod === 'year'
  function navigate(delta: -1 | 1) {
    if (showYear) {
      setYear(y => y + delta)
      return
    }
    const next = new Date(year, month - 1 + delta, 1)
    setYear(next.getFullYear())
    setMonth(next.getMonth() + 1)
  }

  const range = useMemo(() => statisticsPeriod(year, month, monthStartDay ?? 1, showYear),
    [year, month, monthStartDay, showYear])
  const url = monthStartDay === null ? null : `/api/transactions?from=${range.from}&to=${range.to}`
  const { data, error, isLoading, mutate } = useSWR<Transaction[]>(url, fetcher)
  const category = useMemo(() => categoryBreakdown(data ?? [], categories, view === 'budget' ? 'expense' : categoryType),
    [data, categories, categoryType, view])
  const content = useMemo(() => contentBreakdown(view === 'content' ? data ?? [] : [], contentType, contentPeriod, range),
    [data, view, contentType, contentPeriod, range])

  // 예산 뷰
  const { rows: budgetStats, totalBudget, trackedExpense } = useMemo(() => {
    const summary = getBudgetSummary(categories, budgets, data ?? [], year, month)
    summary.rows.sort((a, b) => a.cat.order - b.cat.order)
    return summary
  }, [categories, budgets, data, year, month])
  const budgetPace = monthStartDay === null ? null : getBudgetPace(totalBudget, trackedExpense, year, month, monthStartDay)

  const missing = (view !== 'content' && failedLoads.includes('categories')) ||
    (view === 'budget' && failedLoads.includes('budgets'))
  if (!ready || monthStartDay === null) {
    return <p className="py-16 text-center text-sm text-[var(--color-text-sub)]">불러오는 중…</p>
  }

  return (
    <div className="min-h-full bg-[var(--color-surface)]">
      {/* 헤더 */}
      <div className="sticky top-0 z-30 bg-[var(--color-surface)] border-b border-[var(--color-border)] shadow-[0_1px_0_rgba(0,0,0,0.02)]">
        <div className="flex items-center justify-between px-4 py-3">
          <button onClick={() => navigate(-1)} className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-[var(--color-text-sub)] hover:bg-[var(--color-surface-sub)]" aria-label={showYear ? '이전 연도' : '이전 달'}>
            <ChevronLeft size={20} />
          </button>
          <div className="text-center">
            <div className="text-[17px] font-semibold text-[var(--color-text)]">{year}년{!showYear && ` ${month}월`}</div>
            {monthStartDay > 1 && (
              <p className="text-xs tabular-nums text-[var(--color-text-sub)]">{range.from} ~ {range.to}</p>
            )}
          </div>
          <button onClick={() => navigate(1)} className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-[var(--color-text-sub)] hover:bg-[var(--color-surface-sub)]" aria-label={showYear ? '다음 연도' : '다음 달'}>
            <ChevronRight size={20} />
          </button>
        </div>

        {/* 뷰 탭 */}
        <div className="flex px-4 pb-0">
          {(Object.keys(VIEW_LABELS) as StatView[]).map(v => (
            <button
              key={v}
              onClick={() => setView(v)}
              className={`flex-1 py-2.5 text-[13px] font-medium border-b-2 transition-colors ${
                view === v
                  ? 'border-[var(--color-primary)] text-[var(--color-primary)]'
                  : 'border-transparent text-[var(--color-text-sub)]'
              }`}
            >
              {VIEW_LABELS[v]}
            </button>
          ))}
        </div>
      </div>

      <div className="max-w-2xl mx-auto pb-24">
        {error && (
          <div role="alert" className="px-4 py-5 text-center text-sm">
            <p>{data ? '최신 거래를 확인하지 못해 이전 통계를 표시합니다.' : '거래를 불러오지 못했습니다.'}</p>
            <button className="mt-2 text-[var(--color-primary)]" onClick={() => mutate()}>다시 시도</button>
          </div>
        )}
        {missing || (error && !data) ? null : isLoading ? (
          <div className="flex justify-center py-16 text-[var(--color-text-sub)] text-sm">
            불러오는 중…
          </div>
        ) : (
          <>
            {view === 'category' && (
              <CategoryView
                stats={category.rows}
                total={category.total}
                categoryType={categoryType}
                setCategoryType={setCategoryType}
              />
            )}
            {view === 'budget' && (
              <BudgetView
                settingsUrl={`/statistics/budget-settings?year=${year}&month=${month}`}
                stats={budgetStats}
                total={trackedExpense}
                untracked={category.total - trackedExpense}
                totalBudget={totalBudget}
                budgetPct={budgetPace?.spendPct ?? 0}
                pace={budgetPace}
              />
            )}
            {view === 'content' && (
              <ContentView
                summary={content}
                contentType={contentType}
                setContentType={setContentType}
                contentPeriod={contentPeriod}
                setContentPeriod={setContentPeriod}
              />
            )}
          </>
        )}
      </div>
    </div>
  )
}

/* ──────────────── 카테고리 뷰 ──────────────── */

function CategoryTooltip({ active, payload }: { active?: boolean; payload?: { name: string; value: number }[] }) {
  if (!active || !payload?.length) return null
  return (
    <div className="bg-[var(--color-surface)] border border-[var(--color-border)] rounded-xl p-3 shadow-[0px_4px_12px_rgba(0,0,0,0.12)] text-xs">
      <p className="font-semibold text-[var(--color-text)]">{payload[0].name}</p>
      <p className="text-[var(--color-text-body)]">{formatAmount(payload[0].value)}원</p>
    </div>
  )
}

function CategoryView({
  stats, total, categoryType, setCategoryType,
}: {
  stats: ReturnType<typeof categoryBreakdown>['rows']
  total: number
  categoryType: StatType
  setCategoryType: (v: StatType) => void
}) {
  const isIncome = categoryType === 'income'

  if (total === 0) {
    return (
      <div className="px-4 pt-4">
        <CategoryTypeTabs value={categoryType} onChange={setCategoryType} />
        <div className="flex flex-col items-center justify-center py-16 text-[var(--color-text-sub)]">
          <p className="text-[15px]">이번 달 {isIncome ? '수입' : '지출'} 내역이 없습니다</p>
        </div>
      </div>
    )
  }

  const chartData = stats.map(s => ({ name: s.name, value: s.amount, color: s.color }))

  return (
    <div className="px-4 pt-4">
      <CategoryTypeTabs value={categoryType} onChange={setCategoryType} />

      {/* 도넛 차트 */}
      <div className="flex justify-center mb-4">
        <div className="relative">
          <ResponsiveContainer width={200} height={200}>
            <PieChart>
              <Pie data={chartData} dataKey="value" innerRadius={55} outerRadius={85} strokeWidth={0}>
                {chartData.map((d, i) => <Cell key={i} fill={d.color} />)}
              </Pie>
              <Tooltip content={<CategoryTooltip />} />
            </PieChart>
          </ResponsiveContainer>
          <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
            <p className="text-[11px] text-[var(--color-text-sub)]">{isIncome ? '총 수입' : '소비 지출'}</p>
            <p className={`text-[15px] font-bold tabular-nums ${isIncome ? 'text-[var(--color-income)]' : 'text-[var(--color-expense)]'}`}>{formatAmount(total)}원</p>
          </div>
        </div>
      </div>

      {!isIncome && <p className="text-center text-xs text-[var(--color-text-sub)]">대출 상환과 이체 수수료는 소비 지출에서 제외합니다.</p>}

      {/* 카테고리 목록 */}
      <div className="space-y-0">
        {stats.map(s => (
          <div key={s.id} className="flex items-center gap-3 py-3 border-b border-[var(--color-border)] last:border-0">
            <CatIcon icon={s.icon} id={s.id} size={32} />
            <span className="flex-1 text-[14px] text-[var(--color-text)] truncate">{s.name}</span>
            <span className="text-[13px] text-[var(--color-text-sub)] w-10 text-right tabular-nums">
              {s.pct.toFixed(1)}%
            </span>
            <span className="text-[14px] font-semibold text-[var(--color-text)] tabular-nums w-28 text-right">
              {formatAmount(s.amount)}원
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}

function CategoryTypeTabs({ value, onChange }: { value: StatType; onChange: (v: StatType) => void }) {
  return (
    <div className="mb-4 flex gap-2">
      {(['income', 'expense'] as StatType[]).map(t => (
        <button
          key={t}
          onClick={() => onChange(t)}
          className={`h-9 rounded-full px-4 text-[13px] font-medium transition-colors ${
            value === t
              ? 'bg-[var(--color-primary)] text-white'
              : 'bg-[var(--color-surface-sub)] text-[var(--color-text-sub)]'
          }`}
        >
          {t === 'income' ? '수입' : '지출'}
        </button>
      ))}
    </div>
  )
}

/* ──────────────── 예산 뷰 ──────────────── */

interface BudgetStat {
  cat: Category
  budget: number
  spent: number
  isDirect: boolean
  pct: number
  over: boolean
}

function BudgetView({
  settingsUrl, stats, total, untracked, totalBudget, budgetPct, pace,
}: {
  settingsUrl: string
  stats: BudgetStat[]
  total: number
  untracked: number
  totalBudget: number
  budgetPct: number
  pace: ReturnType<typeof getBudgetPace> | null
}) {
  if (totalBudget === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-16 gap-3 text-[var(--color-text-sub)]">
        <p className="text-[15px] text-center">예산을 설정하면 지출 현황을 비교할 수 있습니다</p>
        <Link
          href={settingsUrl}
          className="px-5 py-2 rounded-xl text-[14px] font-semibold text-[var(--color-primary)] border border-[var(--color-primary)]"
        >
          예산 설정
        </Link>
      </div>
    )
  }

  return (
    <div className="px-4 pt-4 space-y-4">
      {/* 전체 요약 */}
      <div className="bg-[var(--color-surface)] border border-[var(--color-border)] rounded-2xl p-4 shadow-[0px_2px_8px_rgba(0,0,0,0.08)]">
        <div className="flex justify-between text-[13px] text-[var(--color-text-sub)] mb-2">
          <span>총 예산 {formatAmount(totalBudget)}원</span>
          <span>소비 {formatAmount(total)}원</span>
        </div>
        <div className="relative pt-7">
          {pace?.isCurrentPeriod && (
            <BudgetTodayMarker dayPct={pace.dayPct} clampedDayPct={pace.clampedDayPct} label />
          )}
          <div className="h-2 bg-[var(--color-surface-sub)] rounded-full overflow-hidden">
            <div
              className="h-full rounded-full transition-all"
              style={{ width: `${Math.min(budgetPct, 100)}%`, backgroundColor: budgetPct >= 100 ? 'var(--color-expense)' : pace?.isCurrentPeriod && pace.spendPct > pace.dayPct + 5 ? 'var(--color-warning)' : 'var(--color-primary)' }}
            />
          </div>
        </div>
        {pace?.isCurrentPeriod && (
          <div className="flex justify-between mt-2 text-[12px] text-[var(--color-text-sub)]">
            <span>월 진행 {pace.dayPct.toFixed(0)}%</span>
            <span>월말 예상 {formatAmount(pace.projectedSpend)}원</span>
          </div>
        )}
        <div className="flex justify-between mt-2 text-[12px]">
          <span className="text-[var(--color-text-sub)]">소진율 {budgetPct.toFixed(1)}%</span>
          <span className={total > totalBudget ? 'text-[var(--color-expense)]' : 'text-[var(--color-income)]'}>
            {total > totalBudget ? `초과 ${formatAmount(total - totalBudget)}원` : `잔여 ${formatAmount(totalBudget - total)}원`}
          </span>
        </div>
      </div>

      {untracked > 0 && (
        <p className="text-xs text-[var(--color-text-sub)]">
          숨김·예산 비대상·미분류 지출 {formatAmount(untracked)}원은 소진율에서 제외했습니다.
        </p>
      )}

      {/* 카테고리별 */}
      <div className="bg-[var(--color-surface)] border border-[var(--color-border)] rounded-2xl shadow-[0px_2px_8px_rgba(0,0,0,0.08)] divide-y divide-[var(--color-border)]">
        {stats.map(({ cat, budget, spent, isDirect, pct, over }) => (
          <div key={cat.id} className="px-4 py-3">
            <div className="flex items-center justify-between mb-1.5">
              <div className="flex items-center gap-2">
                <CatIcon icon={cat.icon || '📦'} id={cat.id} size={28} />
                <span className="text-[14px] text-[var(--color-text)]">{cat.name}</span>
                {!isDirect && budget > 0 && (
                  <span className="text-[10px] text-[var(--color-text-placeholder)] bg-[var(--color-surface-sub)] px-1.5 py-0.5 rounded">
                    이전 달 기준
                  </span>
                )}
              </div>
              <span className={`text-[12px] font-semibold tabular-nums ${over ? 'text-[var(--color-expense)]' : 'text-[var(--color-text-sub)]'}`}>
                {budget === 0 ? '예산 없음' : over ? `초과 ${formatAmount(spent - budget)}원` : `잔여 ${formatAmount(budget - spent)}원`}
              </span>
            </div>
            <div className="relative">
              {pace?.isCurrentPeriod && budget > 0 && (
                <BudgetTodayMarker dayPct={pace.dayPct} clampedDayPct={pace.clampedDayPct} />
              )}
              <div className="h-1.5 bg-[var(--color-surface-sub)] rounded-full overflow-hidden">
                <div
                  className="h-full rounded-full transition-all"
                  style={{ width: `${pct}%`, backgroundColor: over ? 'var(--color-expense)' : categoryColor(cat.id) }}
                />
              </div>
            </div>
            <div className="flex justify-between mt-1 text-[11px] text-[var(--color-text-placeholder)] tabular-nums">
              <span>{formatAmount(spent)}원 사용</span>
              <span>예산 {formatAmount(budget)}원</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

/* ──────────────── 내용별 뷰 ──────────────── */

function ContentView({
  summary, contentType, setContentType, contentPeriod, setContentPeriod,
}: {
  summary: ReturnType<typeof contentBreakdown>
  contentType: StatType
  setContentType: (v: StatType) => void
  contentPeriod: ContentPeriod
  setContentPeriod: (v: ContentPeriod) => void
}) {
  return (
    <div className="pt-4">
      {/* 지출/수입 탭 */}
      <div className="flex px-4 gap-2 mb-3">
        {(['income', 'expense'] as StatType[]).map(t => (
          <button
            key={t}
            onClick={() => setContentType(t)}
            className={`px-4 py-1.5 rounded-full text-[13px] font-medium transition-colors ${
              contentType === t
                ? 'bg-[var(--color-primary)] text-white'
                : 'bg-[var(--color-surface-sub)] text-[var(--color-text-sub)]'
            }`}
          >
            {t === 'expense' ? '지출' : '수입'}
          </button>
        ))}
      </div>

      {/* 기간 탭 */}
      <div className="flex px-4 gap-2 mb-4">
        {(['month', 'week', 'year'] as ContentPeriod[]).map(p => (
          <button
            key={p}
            onClick={() => setContentPeriod(p)}
            className={`px-3 py-1 rounded-lg text-[12px] font-medium transition-colors ${
              contentPeriod === p
                ? 'bg-[var(--color-text)] text-[var(--color-surface)]'
                : 'bg-[var(--color-surface-sub)] text-[var(--color-text-sub)]'
            }`}
          >
            {p === 'month' ? '내용별' : p === 'week' ? '주별' : '연별'}
          </button>
        ))}
      </div>

      {summary.count > 0 && (
        <div className="flex justify-between px-4 pb-3 text-sm font-semibold tabular-nums">
          <span>{contentType === 'expense' ? '소비 지출' : '수입'} {summary.count}건</span>
          <span>{formatAmount(summary.total)}원</span>
        </div>
      )}
      {summary.count === 0 ? (
        <div className="flex flex-col items-center py-12 text-[var(--color-text-sub)] text-[14px]">
          {contentType === 'expense' ? '지출 내역이 없습니다' : '수입 내역이 없습니다'}
        </div>
      ) : (
        <div className="px-4 space-y-0 bg-[var(--color-surface)] border border-[var(--color-border)] rounded-t-2xl shadow-[0px_2px_8px_rgba(0,0,0,0.08)]">
          {summary.rows.map((s, i) => (
            <div
              key={`${s.label}-${i}`}
              className="flex items-center justify-between gap-3 py-3.5 border-b border-[var(--color-border)] last:border-0"
            >
              <div className="min-w-0 break-words">
                <div className="text-[14px] text-[var(--color-text)]">{s.label}</div>
                <div className="text-[12px] text-[var(--color-text-sub)] mt-0.5">{s.count}건</div>
              </div>
              <div
                className={`shrink-0 text-[15px] font-semibold tabular-nums ${
                  contentType === 'expense' ? 'text-[var(--color-expense)]' : 'text-[var(--color-income)]'
                }`}
              >
                {formatAmount(s.total)}원
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
