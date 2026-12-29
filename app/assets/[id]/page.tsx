'use client'

import { use, useEffect, useState } from 'react'
import useSWR from 'swr'
import { useLedgerRequest } from '@/lib/use-ledger-request'
import { assetHistory, historyChange } from '@/lib/assetHistory'
import { useRouter } from 'next/navigation'
import { ChevronLeft, Pencil } from 'lucide-react'
import { savingsDayLabel, savingsAmountLabel, savingsAmounts } from '@/lib/savings'
import { useStore } from '@/lib/store'
import { formatAmount, formatBalance, formatDate, formatNetFlow } from '@/lib/utils'
import { assetBalanceDelta, estimateLoanPayoff, getDebtBalance, getLoanRepaymentPrincipal, isDebtAssetType } from '@/lib/finance'
import AssetForm from '@/components/assets/AssetForm'
import type { Asset, Transaction } from '@/lib/types'

interface Props {
  params: Promise<{ id: string }>
}

interface DetailProps {
  asset: Asset
  transactions: Transaction[]
}

function LoanDetail({ asset, transactions }: DetailProps) {
  const payoff = estimateLoanPayoff({
    balance: asset.balance,
    annualInterestRate: asset.interest_rate ?? 0,
    monthlyPayment: asset.monthly_payment ?? 0,
    paymentDay: asset.payment_day ?? 0,
  })

  return (
    <div className="space-y-4">
      {/* 대출 정보 카드 */}
      <div className="bg-[var(--color-surface-sub)] rounded-2xl p-4 space-y-3">
        <p className="text-xs font-semibold text-[var(--color-text-sub)] uppercase tracking-wide">대출 정보</p>
        <div className="grid grid-cols-2 gap-y-2 text-sm">
          {asset.principal != null && asset.principal > 0 && (
            <>
              <span className="text-[var(--color-text-sub)]">원금</span>
              <span className="text-right font-medium text-[var(--color-text)]">{formatAmount(asset.principal)}원</span>
            </>
          )}
          {asset.interest_rate != null && asset.interest_rate > 0 && (
            <>
              <span className="text-[var(--color-text-sub)]">이자율</span>
              <span className="text-right font-medium text-[var(--color-text)]">{asset.interest_rate}%</span>
            </>
          )}
          {asset.start_date && (
            <>
              <span className="text-[var(--color-text-sub)]">시작일</span>
              <span className="text-right font-medium text-[var(--color-text)]">{asset.start_date}</span>
            </>
          )}
          {asset.end_date && (
            <>
              <span className="text-[var(--color-text-sub)]">등록 만기일</span>
              <span className="text-right font-medium text-[var(--color-text)]">{asset.end_date}</span>
            </>
          )}
          {asset.payment_day != null && asset.payment_day > 0 && (
            <>
              <span className="text-[var(--color-text-sub)]">상환일</span>
              <span className="text-right font-medium text-[var(--color-text)]">매월 {asset.payment_day}일</span>
            </>
          )}
          {asset.monthly_payment != null && asset.monthly_payment > 0 && (
            <>
              <span className="text-[var(--color-text-sub)]">월 상환액</span>
              <span className="text-right font-medium text-[var(--color-text)]">{formatAmount(asset.monthly_payment)}원</span>
            </>
          )}
          {asset.interest_rate != null && asset.interest_rate > 0 && getDebtBalance(asset.balance) > 0 && (
            <>
              <span className="text-[var(--color-text-sub)]">월 예상 이자</span>
              <span className="text-right font-medium text-[var(--color-text)]">{formatAmount(payoff.monthlyInterest)}원</span>
            </>
          )}
          {payoff.status === 'paid_off' ? (
            <>
              <span className="text-[var(--color-text-sub)]">상환 상태</span>
              <span className="text-right font-semibold text-[var(--color-income-strong)]">완납</span>
            </>
          ) : asset.monthly_payment != null && asset.monthly_payment > 0 && (
            <>
              <span className="text-[var(--color-text-sub)]">예상 원금 상환</span>
              <span className={`text-right font-medium ${payoff.firstPrincipalPayment > 0 ? 'text-[var(--color-text)]' : 'text-[var(--color-expense)]'}`}>
                {payoff.firstPrincipalPayment > 0 ? `${formatAmount(payoff.firstPrincipalPayment)}원` : '월 이자 이하'}
              </span>
              <span className="text-[var(--color-text-sub)]">예상 완납</span>
              <span className={`text-right font-medium ${payoff.status === 'ok' ? 'text-[var(--color-text)]' : 'text-[var(--color-expense)]'}`}>
                {payoff.status === 'ok'
                  ? `${payoff.estimatedPayoffDate} (${payoff.estimatedMonths}회)`
                  : '계산 불가'}
              </span>
            </>
          )}
          <span className="text-[var(--color-text-sub)]">남은 잔액</span>
          <span className="text-right font-semibold text-[var(--color-expense)]">{formatAmount(getDebtBalance(asset.balance))}원</span>
        </div>
      </div>

      <BalanceHistory asset={asset} transactions={transactions} />
    </div>
  )
}

function SavingsDetail({ asset, transactions }: DetailProps) {
  const { savingsGoals, failedLoads } = useStore()
  const router = useRouter()
  const linkedGoals = savingsGoals.filter(g => g.asset_id === asset.id)

  return (
    <div className="space-y-4">
      {/* 연결된 저축 목표 */}
      <div className="bg-[var(--color-surface-sub)] rounded-2xl overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--color-border)]">
          <p className="text-sm font-semibold text-[var(--color-text)]">연결된 저축 목표</p>
          <button
            onClick={() => router.push('/savings')}
            className="text-xs text-[var(--color-primary)]"
          >
            + 목표 추가
          </button>
        </div>
        {failedLoads.includes('savingsGoals') ? (
          <p className="px-4 py-4 text-sm text-[var(--color-text-sub)]">저축 목표를 불러오지 못했습니다.</p>
        ) : linkedGoals.length === 0 ? (
          <div className="px-4 py-6 text-center text-sm text-[var(--color-text-sub)]">
            연결된 저축 목표가 없습니다
          </div>
        ) : (
          linkedGoals.map(goal => {
            const amounts = savingsAmounts(goal)
            const pct = amounts.progress
            return (
              <div key={goal.id} className="px-4 py-3 border-b border-[var(--color-border)] last:border-b-0 space-y-2">
                <div className="flex items-center justify-between">
                  <p className="min-w-0 truncate text-sm font-medium text-[var(--color-text)]">{goal.name}</p>
                  {goal.target_date && (
                    <p className="text-xs text-[var(--color-text-sub)]">
                      {savingsDayLabel(goal.target_date)}
                    </p>
                  )}
                </div>
                <div className="h-1.5 rounded-full bg-[var(--color-border)] overflow-hidden">
                  <div className="h-full rounded-full bg-[var(--color-primary)] transition-all" style={{ width: `${pct}%` }} />
                </div>
                <div className="flex flex-wrap justify-between gap-x-2 text-xs text-[var(--color-text-sub)]">
                  <span>{formatAmount(goal.current_amount)}원</span>
                  <span>{pct}% / {formatAmount(goal.target_amount)}원</span>
                </div>
                <p className="text-xs tabular-nums text-[var(--color-text-sub)]">{savingsAmountLabel(amounts)}</p>
              </div>
            )
          })
        )}
      </div>

      {/* 입출금 내역 */}
      <BalanceHistory asset={asset} transactions={transactions} />
    </div>
  )
}

function BalanceHistory({ asset, transactions }: DetailProps) {
  const debt = isDebtAssetType(asset.group_type)
  const loan = asset.group_type === 'loan'
  const showBalance = (value: number) => formatBalance(debt ? getDebtBalance(value) : value)
  // Rewind every movement, including loan draws, before filtering to repayments.
  const { rows, excluded, baseline, checkpointBalance } = assetHistory(asset, transactions)
  const visible = (tx: Transaction) => !loan || (tx.type === 'loan_repayment' && tx.to_asset_id === asset.id)
  const applied = rows.filter(row => visible(row.tx))
  const separate = applied.filter(row => row.separate)
  const included = excluded.filter(visible)
  const entry = loan ? '상환' : '거래'

  function movement(tx: Transaction, after?: number) {
    const delta = assetBalanceDelta(tx, asset.id)
    const change = historyChange(delta, debt)
    const color = loan || delta < 0 ? 'text-[var(--color-expense)]'
      : delta > 0 ? 'text-[var(--color-income)]' : 'text-[var(--color-text-sub)]'
    return (
      <div key={tx.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-[var(--color-border)] px-4 py-3 last:border-b-0">
        <div className="min-w-0 flex-1 basis-24">
          <p className="truncate text-sm text-[var(--color-text-body)]">
            {tx.content || (loan ? '대출 상환' : tx.type === 'asset' ? '잔액 조정' : tx.type)}
          </p>
          <p className="text-xs text-[var(--color-text-sub)]">{formatDate(tx.date)}</p>
          {loan && tx.fee > 0 && <p className="text-xs text-[var(--color-text-body)]">
            원금 {formatAmount(getLoanRepaymentPrincipal(tx))}원 · 이자 {formatAmount(tx.fee)}원
          </p>}
        </div>
        <div className="ml-auto text-right tabular-nums">
          <span className={`text-sm font-semibold ${color}`}>
            {loan ? `상환 ${formatAmount(tx.amount)}원` : formatNetFlow(change)}
          </span>
          {after !== undefined && !(debt && after > 0) && (
            <p className="text-xs text-[var(--color-text-body)]">
              {debt ? '남은 부채' : '잔액'} {showBalance(after)}원
            </p>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="overflow-hidden rounded-2xl bg-[var(--color-surface-sub)]">
      <div className="border-b border-[var(--color-border)] px-4 py-3">
        <p className="text-sm font-semibold text-[var(--color-text)]">
          {loan ? '상환 내역' : debt ? '부채 변동 이력' : '잔액 변동 이력'}
        </p>
      </div>
      {loan && !applied.length && !included.length && (
        <p className="px-4 py-6 text-center text-sm text-[var(--color-text-sub)]">상환 내역이 없습니다</p>
      )}
      {applied.filter(row => !row.separate).map(({ tx, after }) => movement(tx, after))}
      <div className="bg-[var(--color-surface)] px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-x-3 text-sm font-semibold text-[var(--color-text)]">
          <span>{checkpointBalance === null ? '초기 잔액' : '기준일 잔액'}</span>
          <span className="tabular-nums">{showBalance(checkpointBalance ?? baseline)}원</span>
        </div>
        <p className="mt-1 text-xs text-[var(--color-text-body)]">
          {asset.balance_date ? formatDate(asset.balance_date) : '기준일 없음'}
          {checkpointBalance !== null && baseline !== checkpointBalance && ` · 별도 반영 전 ${showBalance(baseline)}원`}
        </p>
      </div>
      {/* Dates before the cutoff do not have a reliable historical balance. */}
      {separate.length > 0 && (
        <>
          <p className="px-4 pt-3 text-xs font-medium text-[var(--color-text-body)]">기준일 잔액에 별도 반영한 {entry}</p>
          {separate.map(({ tx }) => movement(tx))}
        </>
      )}
      {included.length > 0 && (
        <>
          <p className="border-t border-[var(--color-border)] px-4 pt-3 text-xs font-medium text-[var(--color-text-body)]">
            기준 잔액에 이미 포함된 {entry}
          </p>
          {included.map(tx => movement(tx))}
        </>
      )}
    </div>
  )
}

export default function AssetDetailPage({ params }: Props) {
  const { id } = use(params)
  const router = useRouter()
  const { assets, ready, refreshAssets, recoverAsset } = useStore()
  const request = useLedgerRequest()
  const [sheetOpen, setSheetOpen] = useState(false)

  const listed = assets.find(a => a.id === id)
  const { data, error, mutate, isValidating } = useSWR<DetailProps>(
    ready && listed?.track_detail ? ['asset-history', id] : null,
    async () => {
      const res = await request(`/api/assets/${encodeURIComponent(id)}`, { cache: 'no-store' })
      if (res.status === 401 || res.status === 403) window.location.assign('/login')
      const detail = await res.json()
      if (!res.ok) {
        if (res.status === 404) recoverAsset(id, res.status, detail?.error_detail)
        throw new Error('자산 조회 실패')
      }
      if (detail?.asset?.id !== id || !Array.isArray(detail.transactions)) throw new Error('자산 응답 오류')
      return detail
    },
    {
      dedupingInterval: 0,
      shouldRetryOnError: false,
      onSuccess(detail) {
        if (JSON.stringify(detail.asset) !== JSON.stringify(listed)) void refreshAssets()
      },
    },
  )
  const asset = listed && (data?.asset ?? listed)
  const transactions = data?.transactions
  const shouldRedirectToAssets = ready && asset && !asset.track_detail

  useEffect(() => {
    if (shouldRedirectToAssets) {
      router.replace('/assets')
    }
  }, [router, shouldRedirectToAssets])

  if (!ready) {
    return (
      <div className="flex items-center justify-center py-16 text-[var(--color-text-sub)]">
        <p className="text-sm">불러오는 중…</p>
      </div>
    )
  }

  if (!asset) {
    return (
      <div className="flex items-center justify-center py-16 text-[var(--color-text-sub)]">
        <p className="text-sm">자산을 찾을 수 없습니다</p>
      </div>
    )
  }

  if (shouldRedirectToAssets) {
    return null
  }

  return (
    <>
      <div className="flex flex-col">
        {/* 헤더 */}
        <div className="sticky top-0 z-10 bg-[var(--color-surface)] border-b border-[var(--color-border)] px-4 py-3">
          <div className="flex items-center justify-between">
            <button
              onClick={() => router.back()}
              className="inline-flex h-11 w-11 items-center justify-center rounded-xl hover:bg-[var(--color-surface-sub)] transition-colors"
              aria-label="뒤로"
            >
              <ChevronLeft size={20} className="text-[var(--color-text)]" />
            </button>
            <div className="text-center">
              <h1 className="text-[17px] font-bold text-[var(--color-text)]">{asset.name}</h1>
              <p className={`text-lg font-bold ${isDebtAssetType(asset.group_type) ? 'text-[var(--color-expense)]' : 'text-[var(--color-text)]'}`}>
                {formatBalance(isDebtAssetType(asset.group_type) ? getDebtBalance(asset.balance) : asset.balance)}원
              </p>
            </div>
            <button
              onClick={() => setSheetOpen(true)}
              disabled={!data || !!error || isValidating}
              className="inline-flex h-11 w-11 items-center justify-center rounded-xl hover:bg-[var(--color-surface-sub)] transition-colors"
              aria-label="자산 수정"
            >
              <Pencil size={18} className="text-[var(--color-text-sub)]" />
            </button>
          </div>
        </div>

        <div className="p-4">
          {error ? (
            <div role="alert" className="text-center text-sm text-[var(--color-text-sub)]">
              <p>거래 내역을 불러오지 못했습니다.</p>
              <button className="p-3 text-[var(--color-primary)]" onClick={() => void mutate()}>다시 시도</button>
            </div>
          ) : !transactions ? (
            <p className="text-center text-sm text-[var(--color-text-sub)]">거래 내역을 불러오는 중…</p>
          ) : asset.group_type === 'loan' ? (
            <LoanDetail asset={asset} transactions={transactions} />
          ) : asset.group_type === 'savings' ? (
            <SavingsDetail asset={asset} transactions={transactions} />
          ) : (
            <BalanceHistory asset={asset} transactions={transactions} />
          )}
        </div>
      </div>

      <AssetForm
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        editing={asset}
      />
    </>
  )
}
