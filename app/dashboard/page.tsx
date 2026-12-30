'use client'

import { useMemo } from 'react'
import useSWR from 'swr'
import { useRouter } from 'next/navigation'
import { ChevronLeft, ChevronRight, Plus, TrendingUp, TrendingDown, Wallet, PiggyBank } from 'lucide-react'
import { useStore } from '@/lib/store'
import { getBudgetSummary } from '@/lib/budget'
import { getManagedBalances, getOutflowAmount, isDebtAssetType } from '@/lib/finance'
import { savingsAmountLabel, savingsAmounts, savingsProgress } from '@/lib/savings'
import { formatAmount, formatBalance } from '@/lib/utils'
import { getMonthRange } from '@/lib/monthStart'
import { useLedgerMonth } from '@/lib/use-ledger-month'
import { fetcher } from '@/lib/fetcher'
import type { Transaction } from '@/lib/types'
import KpiCard from '@/components/dashboard/KpiCard'
import TrendChart from '@/components/dashboard/TrendChart'
import ThemeToggle from '@/components/ui/ThemeToggle'
import CategoryChart from '@/components/dashboard/CategoryChart'
import BudgetProgress from '@/components/dashboard/BudgetProgress'
import RecentList from '@/components/dashboard/RecentList'
import AssetSummary from '@/components/dashboard/AssetSummary'
import MonthlyInsights from '@/components/dashboard/MonthlyInsights'
import Link from 'next/link'

function prevMonths(year: number, month: number, count: number): { year: number; month: number }[] {
  const result = []
  for (let i = count - 1; i >= 0; i--) {
    let y = year, m = month - i
    while (m <= 0) { m += 12; y-- }
    result.push({ year: y, month: m })
  }
  return result
}

export default function DashboardPage() {
  const router = useRouter()
  const { assets, categories, budgets, savingsGoals, ready, failedLoads } = useStore()
  const { year, month, setYear, setMonth, monthStartDay } = useLedgerMonth()
  const budgetReady = !failedLoads.includes('budgets') && !failedLoads.includes('categories')

  const months6 = useMemo(() => prevMonths(year, month, 6), [year, month])

  // 6개월은 연속 구간이므로 전체 범위를 한 번에 조회한다 (월별 개별 호출 6 → 1).
  const rangeKey = useMemo(() => {
    if (monthStartDay === null || !ready) return null
    const from = getMonthRange(months6[0].year, months6[0].month, monthStartDay).from
    const to = getMonthRange(months6[5].year, months6[5].month, monthStartDay).to
    return `/api/transactions?from=${from}&to=${to}`
  }, [months6, monthStartDay, ready])

  const { data: allTxs, isLoading, error, mutate } = useSWR<Transaction[]>(rangeKey, fetcher, { revalidateOnFocus: true })

  // 조회 결과를 월별 버킷으로 분할 (index 0 = 가장 오래된 달 … 5 = 이번 달).
  const monthTxs = useMemo(() => {
    const buckets: Transaction[][] = months6.map(() => [])
    if (!allTxs || monthStartDay === null) return buckets
    const ranges = months6.map(m => getMonthRange(m.year, m.month, monthStartDay))
    for (const tx of allTxs) {
      for (let i = 0; i < ranges.length; i++) {
        if (tx.date >= ranges[i].from && tx.date <= ranges[i].to) { buckets[i].push(tx); break }
      }
    }
    return buckets
  }, [allTxs, months6, monthStartDay])

  const loading = rangeKey !== null && !allTxs && isLoading

  function navMonth(dir: -1 | 1) {
    const next = new Date(year, month - 1 + dir, 1)
    setYear(next.getFullYear())
    setMonth(next.getMonth() + 1)
  }

  const currentTxs = monthTxs[5]
  const trendData = months6.map((m, i) => ({
    label: `${m.month}월`,
    income: monthTxs[i].reduce((sum, tx) => tx.type === 'income' ? sum + tx.amount : sum, 0),
    expense: getOutflowAmount(monthTxs[i]),
  }))
  const { income, expense: outflow } = trendData[5]
  const { income: prevIncome, expense: prevExpense } = trendData[4]
  const { totalDebt, managedBalance } = getManagedBalances(assets)
  const summary = useMemo(() => getBudgetSummary(categories, budgets, currentTxs, year, month),
    [categories, budgets, currentTxs, year, month])
  const { totalBudget, trackedExpense } = summary
  const budgetPct = totalBudget > 0 ? Math.round(trackedExpense / totalBudget * 100) : 0

  const incomeChangePct = prevIncome > 0 ? Math.round(((income - prevIncome) / prevIncome) * 100) : null
  const expenseChangePct = prevExpense > 0 ? Math.round(((outflow - prevExpense) / prevExpense) * 100) : null
  const savingsChangePct = (() => {
    const s = income - outflow
    const ps = prevIncome - prevExpense
    if (ps <= 0) return null
    return Math.round(((s - ps) / Math.abs(ps)) * 100)
  })()

  const sparkIncomes = trendData.map((row, i) => ({ value: row.income, isActive: i === 5 }))
  const sparkExpenses = trendData.map((row, i) => ({ value: row.expense, isActive: i === 5 }))
  const sparkSavings = trendData.map((row, i) => ({ value: row.income - row.expense, isActive: i === 5 }))

  const underTargetAssets = useMemo(
    () => assets.filter(a => a.visible && a.target_balance_enabled && a.target_balance > 0 && !isDebtAssetType(a.group_type) && a.balance < a.target_balance),
    [assets]
  )

  const goalsUnavailable = failedLoads.includes('savingsGoals')
  const assetsAvailable = !failedLoads.includes('assets')
  const categoriesAvailable = !failedLoads.includes('categories')
  const upcomingSavings = [...savingsGoals]
    .sort((a, b) => (a.target_date || '9999-12-31').localeCompare(b.target_date || '9999-12-31'))
    .slice(0, 3)

  if (error && !allTxs) {
    return (
      <div role="alert" className="p-6 text-center">
        <p>대시보드 거래를 불러오지 못했습니다.</p>
        <button className="mt-3 text-[var(--color-primary)]" onClick={() => mutate()}>다시 시도</button>
      </div>
    )
  }

  if (!ready || monthStartDay === null || loading) {
    return (
      <div className="flex items-center justify-center py-16 text-[var(--color-text-sub)]">
        <p className="text-sm">불러오는 중…</p>
      </div>
    )
  }

  const yearMonthLabel = `${year}년 ${month}월`

  return (
    <div className="p-4 md:p-6 max-w-3xl mx-auto space-y-4">
      {/* 헤더 */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-bold text-[var(--color-text)]">대시보드</h1>
          <p className="mt-0.5 text-xs leading-4 text-[var(--color-text-sub)]">{yearMonthLabel} 재무 상태를 분석해요</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <div className="flex shrink-0 items-center gap-1">
            <button onClick={() => navMonth(-1)} className="inline-flex h-11 w-11 items-center justify-center rounded-xl hover:bg-[var(--color-surface-sub)]" aria-label="이전 달">
              <ChevronLeft size={18} className="text-[var(--color-text-sub)]" />
            </button>
            <span className="text-sm font-medium text-[var(--color-text)] min-w-[60px] text-center">{month}월</span>
            <button onClick={() => navMonth(1)} className="inline-flex h-11 w-11 items-center justify-center rounded-xl hover:bg-[var(--color-surface-sub)]" aria-label="다음 달">
              <ChevronRight size={18} className="text-[var(--color-text-sub)]" />
            </button>
          </div>
          <ThemeToggle />
          <button
            onClick={() => router.push('/transaction/new')}
            className="flex h-11 shrink-0 items-center gap-1 whitespace-nowrap rounded-xl bg-[var(--color-primary)] px-4 text-sm font-semibold text-white"
          >
            <Plus size={15} /> 내역
          </button>
        </div>
      </div>

      {/* KPI 카드 4개 */}
      <div className="grid grid-cols-2 gap-3">
        {assetsAvailable ? <KpiCard
          label="현재 관리 잔액"
          amount={managedBalance}
          badge={`관리 부채 ${formatAmount(totalDebt)}원`}
          icon={<Wallet size={18} />}
          amountColor={managedBalance < 0 ? 'text-[var(--color-expense)]' : undefined}
        /> : (
          <p className="rounded-2xl border border-[var(--color-border)] p-4 text-sm text-[var(--color-text-sub)]">
            현재 관리 잔액을 불러오지 못했습니다.
          </p>
        )}
        <KpiCard
          label={`${month}월 수입`}
          amount={income}
          badge={incomeChangePct !== null ? `${incomeChangePct >= 0 ? '↑' : '↓'}${Math.abs(incomeChangePct)}% 전월 대비` : undefined}
          badgePositive={incomeChangePct !== null && incomeChangePct > 0}
          icon={<TrendingUp size={18} />}
          sparks={sparkIncomes}
          amountColor="text-[var(--color-income)]"
        />
        <KpiCard
          label={`${month}월 지출`}
          amount={outflow}
          badge={[
            expenseChangePct !== null && `${expenseChangePct >= 0 ? '↑' : '↓'}${Math.abs(expenseChangePct)}% 전월 대비`,
            budgetReady && totalBudget > 0 && `소비 예산 ${budgetPct}% 소진`,
          ].filter(Boolean).join(' · ')}
          icon={<TrendingDown size={18} />}
          sparks={sparkExpenses}
          amountColor="text-[var(--color-expense)]"
        />
        <KpiCard
          label={income >= outflow ? '저축 가능액' : '수지 적자'}
          amount={income - outflow}
          amountColor={income < outflow ? 'text-[var(--color-expense)]' : undefined}
          badge={savingsChangePct !== null ? `${savingsChangePct >= 0 ? '↑' : '↓'}${Math.abs(savingsChangePct)}% 전월 대비` : undefined}
          badgePositive={savingsChangePct !== null && savingsChangePct > 0}
          icon={<PiggyBank size={18} />}
          sparks={sparkSavings}
        />
      </div>

      {/* 월별 추이 */}
      <TrendChart data={trendData} />

      {/* 카테고리 지출 */}
      {categoriesAvailable && <CategoryChart transactions={currentTxs} categories={categories} yearMonth={yearMonthLabel} />}

      {/* 예산 진행 */}
      {budgetReady && <BudgetProgress summary={summary} year={year} month={month} monthStartDay={monthStartDay} />}

      {/* 최근 내역 */}
      {assetsAvailable && categoriesAvailable && <RecentList transactions={currentTxs} categories={categories} assets={assets} />}

      {/* 자산 현황 */}
      {assetsAvailable && <AssetSummary assets={assets} />}

      {/* 채워야 할 계좌 */}
      {assetsAvailable && underTargetAssets.length > 0 && (
        <div className="bg-[var(--color-surface)] border border-[var(--color-border)] rounded-2xl p-4">
          <div className="flex items-center justify-between mb-3">
            <p className="text-sm font-semibold text-[var(--color-text)]">채워야 할 계좌</p>
            <Link href="/assets" className="text-xs text-[var(--color-primary)]">자산 관리 →</Link>
          </div>
          <div className="space-y-2">
            {underTargetAssets.map(a => {
              const shortfall = a.target_balance - a.balance
              const pct = savingsProgress(a.balance, a.target_balance)
              return (
                <div key={a.id}>
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-sm text-[var(--color-text-body)] truncate">{a.name}</span>
                    <span className="shrink-0 text-xs font-semibold text-[var(--color-expense)] ml-2">
                      {formatAmount(shortfall)}원 부족
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="flex-1 h-1.5 rounded-full bg-[var(--color-surface-sub)] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[var(--color-expense)] transition-all"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <span className="shrink-0 text-[11px] text-[var(--color-text-sub)] tabular-nums">
                      {formatBalance(a.balance)} / {formatAmount(a.target_balance)}원
                    </span>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* 저축 목표 */}
      <div className="bg-[var(--color-surface)] border border-[var(--color-border)] rounded-2xl p-4">
        <div className="flex items-center justify-between mb-3">
          <p className="text-sm font-semibold text-[var(--color-text)]">저축 목표</p>
          {!goalsUnavailable && savingsGoals.length > 0 && (
            <Link href="/savings" className="text-xs text-[var(--color-primary)]">목표 관리 →</Link>
          )}
        </div>
        {goalsUnavailable ? (
          <p className="text-sm text-[var(--color-text-sub)]">저축 목표를 불러오지 못했습니다.</p>
        ) : savingsGoals.length === 0 ? (
          <div className="text-center py-4">
            <p className="text-sm text-[var(--color-text-sub)] mb-3">저축 목표를 설정해 보세요</p>
            <Link href="/savings" className="inline-flex h-11 items-center rounded-xl bg-[var(--color-primary)] px-4 text-sm font-semibold text-white">
              목표 설정하기
            </Link>
          </div>
        ) : (
          <div className="space-y-3">
            {upcomingSavings.map(goal => {
              const amounts = savingsAmounts(goal)
              const pct = amounts.progress
              return (
                <div key={goal.id} className="space-y-1.5">
                  <div className="flex justify-between text-sm">
                    <span className="min-w-0 truncate font-medium text-[var(--color-text)]">{goal.name}</span>
                    <span className="text-[var(--color-text-sub)]">{pct}%</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-[var(--color-surface-sub)] overflow-hidden">
                    <div className="h-full rounded-full bg-[var(--color-primary)] transition-all" style={{ width: `${pct}%` }} />
                  </div>
                  <p className="text-xs tabular-nums text-[var(--color-text-sub)]">{savingsAmountLabel(amounts)}</p>
                </div>
              )
            })}
            {savingsGoals.length > 3 && (
              <Link href="/savings" className="block text-xs text-[var(--color-primary)] text-center">+{savingsGoals.length - 3}개 더 보기</Link>
            )}
          </div>
        )}
      </div>

      {/* 인사이트 */}
      {budgetReady && <MonthlyInsights income={income} outflow={outflow} prevIncome={prevIncome} prevOutflow={prevExpense} summary={summary} />}
    </div>
  )
}
