'use client'

import { useState, useEffect, useMemo } from 'react'
import useSWR from 'swr'
import { ChevronLeft, ChevronRight, ArrowUpDown, Repeat, Search, Plus } from 'lucide-react'
import { useStore } from '@/lib/store'
import { useLedgerRequest } from '@/lib/use-ledger-request'
import { categoryBreakdown } from '@/lib/statistics'
import { ledgerList, type FilterType, type SortType } from '@/lib/ledger-list'
import type { Transaction, RecurringTransaction, Memo } from '@/lib/types'
import { formatRecurringSchedule, formatAmount, todayStr } from '@/lib/utils'
import { getDateInDisplayMonth, getCurrentDisplayMonth, getMonthStartDay, getMonthRange, MONTH_START_KEY } from '@/lib/monthStart'
import { fetcher } from '@/lib/fetcher'
import { isRecurringApplied, recurringAssetLabel } from '@/lib/recurring'
import ListTab from '@/components/ledger/ListTab'
import CalendarTab from '@/components/ledger/CalendarTab'
import DayDetailSheet from '@/components/ledger/DayDetailSheet'
import MonthlyTab from '@/components/ledger/MonthlyTab'
import MemoTab from '@/components/ledger/MemoTab'
import { SkeletonCard, SkeletonSummaryCard } from '@/components/ui/Skeleton'
import AddTransactionSheet from '@/components/transaction/AddTransactionSheet'
import { newTransactionSnapshot, transactionFields } from '@/components/transaction/transactionFields'
import MemoForm from '@/components/memo/MemoForm'
import MemoDetail from '@/components/memo/MemoDetail'
import ThemeToggle from '@/components/ui/ThemeToggle'
import CatIcon from '@/components/ui/CatIcon'

type ViewType = 'list' | 'calendar' | 'monthly' | 'summary' | 'memo'

const FILTER_LABELS: Record<FilterType, string> = {
  all: '전체', income: '수입', expense: '지출',
  transfer: '이체', loan_repayment: '대출 상환', loan_received: '대출 수령',
}

const TABS: { id: ViewType; label: string }[] = [
  { id: 'list', label: '일일' },
  { id: 'calendar', label: '달력' },
  { id: 'monthly', label: '월별' },
  { id: 'summary', label: '요약' },
  { id: 'memo', label: '메모' },
]

export default function LedgerPage() {
  const { categories, assets, memos, transactionsChanged } = useStore()
  const ledgerRequest = useLedgerRequest()

  const now = new Date()
  const [year, setYear] = useState(now.getFullYear())
  const [month, setMonth] = useState(now.getMonth() + 1)
  const [monthStartDay, setMonthStartDay] = useState<number | null>(null)
  const [view, setView] = useState<ViewType>('list')
  const [filter, setFilter] = useState<FilterType>('all')
  const [search, setSearch] = useState('')
  const [assetFilter, setAssetFilter] = useState('')
  const [categoryFilter, setCategoryFilter] = useState('')
  const [sort, setSort] = useState<SortType>('newest')
  const [searchOpen, setSearchOpen] = useState(false)
  const [addSheetOpen, setAddSheetOpen] = useState(false)
  const [editSheetTx, setEditSheetTx] = useState<Transaction | null>(null)
  // 달력 탭: 선택한 날짜 상세 시트. addDate는 그 날짜로 거래 추가 시 프리셋.
  const [selectedDate, setSelectedDate] = useState<string | null>(null)
  const [addDate, setAddDate] = useState<string | undefined>(undefined)
  const [recurringDraft, setRecurringDraft] = useState<{ template: RecurringTransaction; date: string; conflict?: string }>()
  const [applyError, setApplyError] = useState('')
  const [applyingId, setApplyingId] = useState<string | null>(null)
  const [memoFormOpen, setMemoFormOpen] = useState(false)
  const [editingMemo, setEditingMemo] = useState<Memo | null>(null)
  const [detailMemoId, setDetailMemoId] = useState<string | null>(null)
  const detailMemo = memos.find(memo => memo.id === detailMemoId) ?? null

  // 월별 탭 전용: 연도 단위 탐색 + 연간 거래 데이터
  const [yearlyYear, setYearlyYear] = useState(now.getFullYear())

  useEffect(() => {
    const startDay = getMonthStartDay()
    const displayMonth = getCurrentDisplayMonth(startDay)
    setMonthStartDay(startDay)
    setYear(displayMonth.year)
    setMonth(displayMonth.month)
    setYearlyYear(displayMonth.year)
  }, [])

  useEffect(() => {
    function onStorage(event: StorageEvent) {
      if (event.key !== MONTH_START_KEY && event.key !== null) return
      if (monthStartDay === null) return
      const day = getMonthStartDay()
      if (day === monthStartDay) return
      const previous = getCurrentDisplayMonth(monthStartDay)
      if (year === previous.year && month === previous.month) {
        const current = getCurrentDisplayMonth(day)
        setYear(current.year)
        setMonth(current.month)
        if (yearlyYear === previous.year) setYearlyYear(current.year)
      }
      setMonthStartDay(day)
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [monthStartDay, year, month, yearlyYear])

  const txUrl = useMemo(() => {
    if (monthStartDay === null) return null
    const { from, to } = getMonthRange(year, month, monthStartDay)
    return `/api/transactions?from=${from}&to=${to}`
  }, [year, month, monthStartDay])

  const yearlyUrl = useMemo(() => {
    if (view !== 'monthly' || monthStartDay === null) return null
    const { from } = getMonthRange(yearlyYear, 1, monthStartDay)
    const { to } = getMonthRange(yearlyYear, 12, monthStartDay)
    return `/api/transactions?from=${from}&to=${to}`
  }, [view, yearlyYear, monthStartDay])

  // 일일 뷰와 메모 탭은 동일한 가계부 기간을 사용한다.
  const listMemos = useMemo(() => {
    if (monthStartDay === null) return []
    const { from, to } = getMonthRange(year, month, monthStartDay)
    return memos.filter(m => m.date && m.date >= from && m.date <= to)
  }, [memos, year, month, monthStartDay])

  const { data: transactions = [], isLoading: loading, error: txError, mutate: mutateTx } = useSWR<Transaction[]>(txUrl, fetcher)
  const { data: yearlyTransactions = [], isLoading: yearlyLoading, error: yearlyError, mutate: mutateYear } = useSWR<Transaction[]>(yearlyUrl, fetcher)
  const { data: recurringRaw, error: recurringError, mutate: mutateRecurring } = useSWR<RecurringTransaction[]>(
    monthStartDay === null ? null : `/api/recurring?month_start_day=${monthStartDay}`, fetcher,
  )
  const loadError = view === 'monthly' ? yearlyError : txError
  const recurringList = !recurringError && Array.isArray(recurringRaw) ? recurringRaw : []

  const todayKey = todayStr()
  const currentDisplayMonth = getCurrentDisplayMonth(monthStartDay ?? 1, todayKey)
  const currentMonthKey = `${year}-${String(month).padStart(2, '0')}`
  const isCurrentMonth = year === currentDisplayMonth.year && month === currentDisplayMonth.month
  const pendingRecurring = recurringList.filter(r => {
    if (!r.enabled || isRecurringApplied(r, currentMonthKey) || monthStartDay === null) return false
    const dueDate = getDateInDisplayMonth(year, month, r.day_of_month, monthStartDay)
    return dueDate <= todayKey
  })

  async function applyRecurring(r: RecurringTransaction) {
    if (applyingId) return
    setApplyError('')
    const date = getDateInDisplayMonth(year, month, r.day_of_month, monthStartDay ?? 1)
    const preview = newTransactionSnapshot(transactionFields(r), date, assets)
    if (!preview) {
      setApplyError('반복 거래에 연결된 자산을 확인해주세요.')
      return
    }
    // Keep one-tap application when all accounts post automatically.
    if (!preview.guard) {
      setRecurringDraft({ template: r, date })
      return
    }
    setApplyingId(r.id)
    try {
      const res = await ledgerRequest(`/api/recurring/${encodeURIComponent(r.id)}/apply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          month: currentMonthKey, month_start_day: monthStartDay ?? 1, revision: r.revision, ...preview.guard,
        }),
      })
      const result = await res.json()
      if (!res.ok) {
        if (result.error_detail?.code === 'CHECKPOINT_CONFLICT') {
          setRecurringDraft({ template: r, date, conflict: result.error })
          return
        }
        if (result.error_detail?.code === 'ALREADY_APPLIED') {
          transactionsChanged({ recurring: true })
          return
        }
        if (res.status === 404 || ['CONFLICT', 'INVALID_TARGET'].includes(result.error_detail?.code))
          transactionsChanged({ recurring: true })
        setApplyError(result.error || '반복 거래를 적용하지 못했습니다.')
        return
      }
      transactionsChanged({ recurring: true })
    } catch {
      setApplyError('적용 결과를 확인하지 못했습니다. 목록을 새로고침해주세요.')
    } finally {
      setApplyingId(null)
    }
  }

  function prevMonth() {
    if (month === 1) { setYear(y => y - 1); setMonth(12) }
    else setMonth(m => m - 1)
  }
  function nextMonth() {
    if (month === 12) { setYear(y => y + 1); setMonth(1) }
    else setMonth(m => m + 1)
  }
  function prevYear() { setYearlyYear(y => y - 1) }
  function nextYear() { setYearlyYear(y => y + 1) }

  const isFiltering = view === 'list' && !!(search.trim() || assetFilter || categoryFilter || filter !== 'all')
  const { filtered, counts, totals, outflow, usedAssets, usedCategories } = useMemo(() =>
    ledgerList(transactions, assets, categories, view === 'list'
      ? { search, assetFilter, categoryFilter, filter, sort }
      : { search: '', assetFilter: '', categoryFilter: '', filter: 'all', sort: 'newest' }),
    [transactions, assets, categories, view, search, assetFilter, categoryFilter, filter, sort])
  const { income, expense, transfer, loan_repayment: loanRepayment, loan_received: loanReceived } = totals
  const transferFees = outflow - expense - loanRepayment
  const { income: incomeCount, expense: expenseCount, transfer: transferCount,
    loan_repayment: loanRepaymentCount, loan_received: loanReceivedCount } = counts
  const netFlow = income - outflow
  const summaryGaugeTotal = Math.max(income, outflow)
  const percentage = (value: number) => summaryGaugeTotal > 0 ? value / summaryGaugeTotal * 100 : 0
  const remainingPct = percentage(Math.max(netFlow, 0))
  const expensePct = percentage(expense)
  const loanRepaymentPct = percentage(loanRepayment)

  function clearFilters() {
    setSearch('')
    setFilter('all')
    setAssetFilter('')
    setCategoryFilter('')
  }

  function handleDelete() {
    transactionsChanged()
  }

  const filterableAssets = assets.filter(a => usedAssets.has(a.id) || a.id === assetFilter)
  const filterableCategories = categories.filter(c => usedCategories.has(c.id) || c.id === categoryFilter)

  // 요약 탭 - 소비 카테고리별 지출
  const catExpense = view === 'summary' ? categoryBreakdown(filtered, categories, 'expense').rows : []

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      {/* 고정 헤더 */}
      <div className="z-10 shrink-0 touch-none select-none overscroll-none bg-[var(--color-surface)]">

        {/* 타이틀 바 */}
        <div className="flex items-center justify-between px-4 h-[44px]">
          <button
            aria-label="거래 검색 및 필터"
            aria-expanded={searchOpen && view === 'list'}
            onClick={() => { setView('list'); setSearchOpen(view !== 'list' || !searchOpen) }}
            className="p-2 -ml-2 rounded-xl hover:bg-[var(--color-surface-sub)] transition-colors"
          >
            <Search size={20} className={view === 'list' && (searchOpen || isFiltering) ? 'text-[var(--color-primary)]' : 'text-[var(--color-text-sub)]'} />
          </button>
          <h1 className="text-[17px] font-bold text-[var(--color-text)]">가계부</h1>
          <ThemeToggle />
        </div>

        {/* 검색/필터 패널 */}
        {view === 'list' && searchOpen && (
          <div className="px-4 pb-2 pt-1.5 space-y-1.5 border-t border-[var(--color-border)]">
            {/* 타입 필터 - PC는 아래 탭 줄에 있으므로 모바일에서만 노출 */}
            <div className="flex gap-1.5 md:hidden overflow-x-auto -mx-0.5 px-0.5 pb-0.5">
              {(Object.keys(FILTER_LABELS) as FilterType[]).map(f => {
                const count = counts[f]
                if (f !== 'all' && f !== filter && count === 0) return null
                return (
                  <button
                    key={f}
                    onClick={() => setFilter(f)}
                    className={`shrink-0 flex items-center gap-1 px-2.5 py-1 text-[12px] font-medium rounded-full transition-colors ${
                      filter === f
                        ? 'bg-[var(--color-primary)] text-white'
                        : 'bg-[var(--color-surface-sub)] text-[var(--color-text-sub)]'
                    }`}
                  >
                    {FILTER_LABELS[f]}
                    <span className="text-xs opacity-80">{count}</span>
                  </button>
                )
              })}
            </div>
            <input
              type="text"
              value={search}
              onChange={e => setSearch(e.target.value)}
              aria-label="거래 검색"
              placeholder="내용·메모·자산·분류·금액 검색"
              autoFocus
              className="tds-field !py-1.5 !text-[14px]"
            />
            <div className="flex gap-2">
              <select
                aria-label="자산 필터"
                value={assetFilter}
                onChange={e => setAssetFilter(e.target.value)}
                className="tds-field flex-1 min-w-0 !py-1.5 !text-[14px]"
              >
                <option value="">모든 자산</option>
                {filterableAssets.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
              <select
                aria-label="분류 필터"
                value={categoryFilter}
                onChange={e => setCategoryFilter(e.target.value)}
                className="tds-field flex-1 min-w-0 !py-1.5 !text-[14px]"
              >
                <option value="">모든 분류</option>
                {filterableCategories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
            {/* 정렬 토글 (상단 버튼에서 이동) */}
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-[13px] text-[var(--color-text-sub)]">
                <ArrowUpDown size={14} /> 정렬
              </span>
              <div className="flex rounded-lg bg-[var(--color-surface-sub)] p-0.5">
                {(['newest', 'oldest'] as SortType[]).map(s => (
                  <button
                    key={s}
                    onClick={() => setSort(s)}
                    className={`px-3 py-1 text-[12px] font-medium rounded-md transition-colors ${
                      sort === s
                        ? 'bg-[var(--color-surface)] text-[var(--color-text)] shadow-[var(--shadow-seg)]'
                        : 'text-[var(--color-text-sub)]'
                    }`}
                  >
                    {s === 'newest' ? '최신순' : '오래된순'}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* 월/연도 이동 — 월별 탭은 연도 단위 */}
        <div className="flex items-center justify-center gap-4 h-[44px]">
          <button
            onClick={view === 'monthly' ? prevYear : prevMonth}
            className="inline-flex h-11 w-11 items-center justify-center rounded-xl hover:bg-[var(--color-surface-sub)] transition-colors"
            aria-label={view === 'monthly' ? '이전 연도' : '이전 달'}
          >
            <ChevronLeft size={20} className="text-[var(--color-text-sub)]" />
          </button>
          <span className="text-[17px] font-semibold text-[var(--color-text)]">
            {monthStartDay === null ? '…' : view === 'monthly' ? `${yearlyYear}년` : `${year}년 ${month}월`}
          </span>
          <button
            onClick={view === 'monthly' ? nextYear : nextMonth}
            className="inline-flex h-11 w-11 items-center justify-center rounded-xl hover:bg-[var(--color-surface-sub)] transition-colors"
            aria-label={view === 'monthly' ? '다음 연도' : '다음 달'}
          >
            <ChevronRight size={20} className="text-[var(--color-text-sub)]" />
          </button>
        </div>

        {/* 탭 바 */}
        <div className="flex border-t border-[var(--color-border)]">
          {TABS.map(tab => (
            <button
              key={tab.id}
              onClick={() => { setView(tab.id); setSearchOpen(false) }}
              className={`flex-1 h-[44px] text-[13px] font-medium border-b-2 transition-colors ${
                view === tab.id
                  ? 'border-[var(--color-primary)] text-[var(--color-primary)]'
                  : 'border-transparent text-[var(--color-text-sub)]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* 타입 필터 탭 — 일일에서만 / PC 전용 */}
        {view === 'list' && (
          <div className="hidden md:flex gap-1.5 px-4 py-1 overflow-x-auto border-t border-[var(--color-border)]">
            {(Object.keys(FILTER_LABELS) as FilterType[]).map(f => {
              const count = counts[f]
              if (f !== 'all' && f !== filter && count === 0) return null
              return (
                <button
                  key={f}
                  onClick={() => setFilter(f)}
                  className={`shrink-0 flex items-center gap-1 px-3 py-1 text-[13px] font-medium transition-colors border-b-2 ${
                    filter === f
                      ? 'border-[var(--color-primary)] text-[var(--color-primary)]'
                      : 'border-transparent text-[var(--color-text-sub)]'
                  }`}
                >
                  {FILTER_LABELS[f]}
                  <span className={`text-xs ${filter === f ? 'text-[var(--color-primary)]' : 'text-[var(--color-text-sub)]'}`}>
                    {count}
                  </span>
                </button>
              )
            })}
          </div>
        )}

        {/* 요약 카드 — 월별 탭은 MonthlyTab 내부에서 자체 렌더 */}
        {view !== 'monthly' && !txError && (
          <div className="px-4 py-3 bg-[var(--color-surface-sub)]">
            {monthStartDay === null || loading ? (
              <SkeletonSummaryCard />
            ) : (
            <div className="bg-[var(--color-surface)] rounded-2xl min-h-20 border border-[var(--color-border)] shadow-[0px_2px_10px_rgba(0,0,0,0.06)] flex flex-col px-[18px] py-3 justify-center">
              <div className="flex min-w-0 items-start justify-between gap-3 mb-[5px]">
                <p className={`min-w-0 truncate text-[16px] font-bold tabular-nums leading-none ${netFlow >= 0 ? 'text-[var(--color-income)]' : 'text-[var(--color-expense)]'}`}>
                  {netFlow >= 0 ? '+' : '-'}{formatAmount(Math.abs(netFlow))}원
                </p>
                {isFiltering ? (
                  <div className="flex shrink-0 items-center gap-2 text-xs">
                    <span aria-live="polite">검색 결과 {filtered.length}건</span>
                    <button onClick={clearFilters} className="text-[var(--color-primary)]">필터 초기화</button>
                  </div>
                ) : <p className="shrink-0 text-[13px] text-[var(--color-text-sub)] -mt-0.5">{month}월 합계</p>}
              </div>
              {summaryGaugeTotal > 0 ? (
                <div className="h-[7px] rounded-full overflow-hidden flex mb-[5px]">
                  {remainingPct > 0 && <div style={{ width: `${remainingPct}%` }} className="bg-[var(--color-income)]" />}
                  {expensePct > 0 && <div style={{ width: `${expensePct}%` }} className="bg-[var(--color-expense)]" />}
                  {loanRepaymentPct > 0 && <div style={{ width: `${loanRepaymentPct}%` }} className="bg-[var(--color-warning)]" />}
                  {transferFees > 0 && <div style={{ width: `${percentage(transferFees)}%` }} className="bg-[var(--color-text-sub)]" />}
                </div>
              ) : (
                <div className="h-[7px] rounded-full bg-[var(--color-surface-sub)] mb-[5px]" />
              )}
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <div className="flex min-w-0 items-center gap-1">
                  <div className="w-1.5 h-1.5 rounded-[1px] bg-[var(--color-income)]" />
                  <span className="text-[10px] text-[var(--color-text-sub)]">수입</span>
                  <span className="min-w-0 truncate text-[11px] font-semibold tabular-nums text-[var(--color-income)]">{formatAmount(income)}원</span>
                </div>
                <div className="flex min-w-0 items-center gap-1">
                  <div className="w-1.5 h-1.5 rounded-[1px] bg-[var(--color-expense)]" />
                  <span className="text-[10px] text-[var(--color-text-sub)]">지출</span>
                  <span className="min-w-0 truncate text-[11px] font-semibold tabular-nums text-[var(--color-expense)]">{formatAmount(expense)}원</span>
                </div>
                {transferFees > 0 && <span className="text-[11px] text-[var(--color-text-sub)]">수수료 {formatAmount(transferFees)}원</span>}
                {loanRepayment > 0 && (
                  <div className="flex min-w-0 items-center gap-1">
                    <div className="w-1.5 h-1.5 rounded-[1px] bg-[var(--color-warning)]" />
                    <span className="text-[10px] text-[var(--color-text-sub)]">상환</span>
                    <span className="min-w-0 truncate text-[11px] font-semibold tabular-nums text-[var(--color-warning)]">{formatAmount(loanRepayment)}원</span>
                  </div>
                )}
              </div>
            </div>
            )}
          </div>
        )}

        {view === 'list' && recurringError && (
          <div role="alert" className="mx-4 mb-2 text-sm text-[var(--color-text-sub)]">
            반복 거래를 불러오지 못했습니다.
            <button className="ml-2 text-[var(--color-primary)]" onClick={() => mutateRecurring()}>다시 시도</button>
          </div>
        )}
        {view === 'list' && applyError && (
          <div role="alert" className="mx-4 mb-2 flex items-center gap-2 text-sm text-[var(--color-expense)]">
            <p className="flex-1">{applyError}</p>
            <button type="button" className="p-2 underline" onClick={() => setApplyError('')}>닫기</button>
          </div>
        )}
        {/* 반복 거래 배너 */}
        {view === 'list' && !txError && !isFiltering && isCurrentMonth && pendingRecurring.length > 0 && (
          <div className="mx-4 mt-0 mb-2 rounded-2xl border border-[var(--color-primary)] bg-[var(--color-primary)]/5 p-3 space-y-2">
          <div className="flex items-center gap-2">
            <Repeat size={14} className="text-[var(--color-primary)]" />
            <p className="text-[13px] font-semibold text-[var(--color-primary)]">오늘까지 미적용 반복 거래 {pendingRecurring.length}건</p>
          </div>
          {pendingRecurring.map(r => (
            <div key={`${r.id}:${r.revision}`} className="flex items-center justify-between gap-2 bg-[var(--color-surface)] rounded-xl px-3 py-2">
              <div className="min-w-0 break-words">
                <p className="text-[13px] font-medium text-[var(--color-text)]">{r.content}</p>
                <p className="text-[11px] text-[var(--color-text-sub)]">
                  {formatRecurringSchedule(r)} · {recurringAssetLabel(r, assets)}
                </p>
              </div>
              <button
                onClick={() => applyRecurring(r)}
                disabled={applyingId !== null}
                className="shrink-0 px-3 py-1.5 rounded-lg bg-[var(--color-primary)] text-white text-[12px] font-semibold disabled:opacity-50"
              >
                {applyingId === r.id ? '적용 중…' : '적용'}
              </button>
            </div>
          ))}
          </div>
        )}
      </div>

      {/* 스크롤 영역 — 탭 콘텐츠만 스크롤 (달력 탭은 한 화면에 맞춤 → 스크롤 없음) */}
      <div className={`min-h-0 flex-1 overscroll-contain ${view === 'calendar' ? 'overflow-hidden' : 'overflow-y-auto'}`}>
      {/* 탭 콘텐츠 */}
      {loadError && view !== 'memo' ? (
        <div role="alert" className="p-6 text-center">
          <p>거래 내역을 불러오지 못했습니다.</p>
          <button className="mt-3 text-[var(--color-primary)]" onClick={() => view === 'monthly' ? mutateYear() : mutateTx()}>다시 시도</button>
        </div>
      ) : (monthStartDay === null || loading) && view !== 'monthly' && view !== 'memo' ? (
        <div className="px-4 pt-3 pb-4 space-y-3">
          <SkeletonCard rows={4} />
          <SkeletonCard rows={3} />
        </div>
      ) : view === 'list' ? (
        <ListTab sort={sort} isFiltering={isFiltering} transactions={filtered} categories={categories} assets={assets} memos={isFiltering ? [] : listMemos} onDelete={handleDelete} onEdit={tx => setEditSheetTx(tx)} onSelectMemo={memo => setDetailMemoId(memo.id)} />
      ) : view === 'calendar' ? (
        <CalendarTab year={year} month={month} monthStartDay={monthStartDay ?? 1} transactions={transactions} selectedDate={selectedDate} onSelectDate={ds => setSelectedDate(ds)} />
      ) : view === 'monthly' ? (
        <MonthlyTab year={yearlyYear} transactions={yearlyTransactions} monthStartDay={monthStartDay ?? 1} loading={yearlyLoading} />
      ) : view === 'summary' ? (
        <div className="p-4 space-y-3">
          <div className="bg-[var(--color-surface)] rounded-2xl border border-[var(--color-border)] overflow-hidden">
            <div className="px-4 py-3 border-b border-[var(--color-border)]">
              <p className="text-[13px] font-semibold text-[var(--color-text-sub)]">유형별 합계</p>
            </div>
            {[
              { label: '수입', value: income, count: incomeCount, color: 'text-[var(--color-income)]', prefix: '+' },
              { label: '지출', value: expense, count: expenseCount, color: 'text-[var(--color-expense)]', prefix: '-' },
              ...(transferCount > 0 ? [{ label: '이체', value: transfer, count: transferCount, color: 'text-[var(--color-text)]', prefix: '' }] : []),
              ...(loanRepaymentCount > 0 ? [{ label: '대출상환', value: loanRepayment, count: loanRepaymentCount, color: 'text-[var(--color-expense)]', prefix: '-' }] : []),
              ...(loanReceivedCount > 0 ? [{ label: '대출수령', value: loanReceived, count: loanReceivedCount, color: 'text-[var(--color-text)]', prefix: '' }] : []),
            ].map(({ label, value, count, color, prefix }) => (
              <div key={label} className="flex items-center justify-between px-4 py-3 border-b border-[var(--color-border)] last:border-0">
                <div>
                  <span className="text-[14px] text-[var(--color-text)]">{label}</span>
                  <span className="ml-2 text-[12px] text-[var(--color-text-sub)]">{count}건</span>
                </div>
                <span className={`text-[15px] font-semibold tabular-nums ${color}`}>{prefix}{formatAmount(value)}원</span>
              </div>
            ))}
          </div>
          {catExpense.length > 0 && (
            <div className="bg-[var(--color-surface)] rounded-2xl border border-[var(--color-border)] overflow-hidden">
              <div className="px-4 py-3 border-b border-[var(--color-border)]">
                <p className="text-[13px] font-semibold text-[var(--color-text-sub)]">소비 카테고리별 지출</p>
              </div>
              {catExpense.map(({ id, amount, name, icon }) => (
                <div key={id} className="flex items-center justify-between px-4 py-3 border-b border-[var(--color-border)] last:border-0">
                  <span className="flex min-w-0 items-center gap-2 text-[14px] text-[var(--color-text)]">
                    <CatIcon icon={icon} id={id} size={24} />
                    <span className="truncate">{name}</span>
                  </span>
                  <span className="text-[15px] font-semibold tabular-nums text-[var(--color-expense)]">-{formatAmount(amount)}원</span>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <MemoTab
          memos={memos}
          periodMemos={listMemos}
          onSelect={memo => setDetailMemoId(memo.id)}
        />
      )}
      </div>

      {/* FAB — 바텀 탭(60px) + safe area + 여백(16px). 메모 탭에서는 새 메모, 그 외엔 거래 추가 */}
      {/* 메모 탭은 PC에도 추가 버튼이 필요하므로 md:hidden 해제 */}
      <div className={`fixed right-4 z-40 ${view === 'memo' ? '' : 'md:hidden'}`} style={{ bottom: 'calc(var(--bottom-nav-total) + var(--fab-gap))' }}>
        <button
          onClick={() => {
            if (view === 'memo') { setEditingMemo(null); setMemoFormOpen(true) }
            else { setAddDate(undefined); setAddSheetOpen(true) }
          }}
          className="h-[var(--fab-size)] w-[var(--fab-size)] rounded-full bg-[var(--color-primary)] flex items-center justify-center shadow-[0px_4px_16px_rgba(49,130,246,0.4)] active:scale-95 transition-transform"
          aria-label={view === 'memo' ? '새 메모' : '거래 추가'}
        >
          <Plus size={20} className="text-white" />
        </button>
      </div>

      <AddTransactionSheet
        open={addSheetOpen || !!editSheetTx || !!recurringDraft}
        mode={editSheetTx ? 'edit' : 'new'}
        initial={editSheetTx ?? undefined}
        transactionId={editSheetTx?.id}
        defaultDate={recurringDraft?.date ?? addDate}
        recurringDraft={addSheetOpen || editSheetTx ? undefined : recurringDraft}
        onClose={() => { setAddSheetOpen(false); setEditSheetTx(null); setAddDate(undefined); setRecurringDraft(undefined) }}
        recurringList={recurringList}
        monthStartDay={monthStartDay ?? 1}
      />

      <DayDetailSheet
        date={selectedDate}
        transactions={selectedDate ? transactions.filter(t => t.date === selectedDate) : []}
        categories={categories}
        assets={assets}
        onClose={() => setSelectedDate(null)}
        onAdd={d => { setSelectedDate(null); setAddDate(d); setAddSheetOpen(true) }}
        onEdit={tx => { setSelectedDate(null); setEditSheetTx(tx) }}
        onDelete={handleDelete}
      />

      <MemoForm
        open={memoFormOpen}
        editing={editingMemo}
        defaultDate={isCurrentMonth ? todayKey : getMonthRange(year, month, monthStartDay ?? 1).from}
        onClose={() => { setMemoFormOpen(false); setEditingMemo(null) }}
      />

      <MemoDetail
        open={!!detailMemo}
        memo={detailMemo}
        onClose={() => setDetailMemoId(null)}
        onEdit={() => { setEditingMemo(detailMemo); setDetailMemoId(null); setMemoFormOpen(true) }}
      />
    </div>
  )
}
