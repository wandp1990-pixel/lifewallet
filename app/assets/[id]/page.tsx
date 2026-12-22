'use client'

import { use, useEffect, useState } from 'react'
import useSWR from 'swr'
import { fetcher } from '@/lib/fetcher'
import { assetHistory } from '@/lib/assetHistory'
import { useRouter } from 'next/navigation'
import { ChevronLeft, Pencil } from 'lucide-react'
import { savingsDayLabel, savingsProgress } from '@/lib/savings'
import { useStore } from '@/lib/store'
import { formatAmount, formatBalance, formatDate } from '@/lib/utils'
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

  const repayCut = asset.balance_date
  const { rows, excluded, baseline } = assetHistory(asset, transactions)
  const isRepayment = (tx: Transaction) => tx.type === 'loan_repayment' && tx.to_asset_id === asset.id
  const repayRows = rows.filter(({ tx }) => isRepayment(tx))
  const preRepays = excluded.filter(isRepayment)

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
          {asset.monthly_payment != null && asset.monthly_payment > 0 && (
            <>
              <span className="text-[var(--color-text-sub)]">예상 원금 상환</span>
              <span className={`text-right font-medium ${payoff.firstPrincipalPayment > 0 ? 'text-[var(--color-text)]' : 'text-[var(--color-expense)]'}`}>
                {payoff.firstPrincipalPayment > 0 ? `${formatAmount(payoff.firstPrincipalPayment)}원` : '월 이자 이하'}
              </span>
              <span className="text-[var(--color-text-sub)]">예상 완납</span>
              <span className={`text-right font-medium ${payoff.status === 'ok' || payoff.status === 'paid_off' ? 'text-[var(--color-text)]' : 'text-[var(--color-expense)]'}`}>
                {payoff.status === 'ok'
                  ? `${payoff.estimatedPayoffDate} (${payoff.estimatedMonths}회)`
                  : payoff.status === 'paid_off'
                    ? '완납'
                    : '계산 불가'}
              </span>
            </>
          )}
          <span className="text-[var(--color-text-sub)]">남은 잔액</span>
          <span className="text-right font-semibold text-[var(--color-expense)]">{formatAmount(getDebtBalance(asset.balance))}원</span>
        </div>
      </div>

      {/* 상환 내역 */}
      <div className="bg-[var(--color-surface-sub)] rounded-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-[var(--color-border)]">
          <p className="text-sm font-semibold text-[var(--color-text)]">상환 내역</p>
        </div>
        {repayRows.length === 0 && preRepays.length === 0 ? (
          <div className="px-4 py-6 text-center text-sm text-[var(--color-text-sub)]">
            상환 내역이 없습니다
          </div>
        ) : (
          <>
            {repayRows.map(({ tx, after }) => (
              <div key={tx.id} className="flex items-center justify-between gap-3 px-4 py-3 border-b border-[var(--color-border)]">
                <div className="min-w-0">
                  <p className="text-sm text-[var(--color-text-body)]">{tx.content || '대출 상환'}</p>
                  <p className="text-xs text-[var(--color-text-sub)]">
                    {formatDate(tx.date)}
                    {tx.fee > 0 ? ` · 원금 ${formatAmount(getLoanRepaymentPrincipal(tx))}원 · 이자 ${formatAmount(tx.fee)}원` : ''}
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <span className="text-sm font-semibold text-[var(--color-expense)]">-{formatAmount(tx.amount)}원</span>
                  <p className="text-xs text-[var(--color-text-sub)]">남은 잔액 {formatAmount(getDebtBalance(after))}원</p>
                </div>
              </div>
            ))}

            {/* 기준선 — 기준일 시점 남은 잔액 */}
            {repayCut && (
              <div className="flex items-center justify-between gap-3 px-4 py-3 bg-[var(--color-surface)]">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-[var(--color-text)]">기준일 잔액</p>
                  <p className="text-xs text-[var(--color-text-sub)]">기준일 {formatDate(repayCut)}</p>
                </div>
                <span className="shrink-0 text-sm font-semibold text-[var(--color-expense)]">{formatAmount(getDebtBalance(baseline))}원</span>
              </div>
            )}

            {/* 기준일 이전 상환 — 잔액 미반영(참고) */}
            {preRepays.length > 0 && (
              <>
                <div className="px-4 py-2 border-t border-[var(--color-border)] bg-[var(--color-surface-sub)]">
                  <p className="text-xs text-[var(--color-text-sub)]">기준일 이전 · 잔액 미반영</p>
                </div>
                {preRepays.map(tx => (
                  <div key={tx.id} className="flex items-center justify-between gap-3 px-4 py-3 border-b border-[var(--color-border)] last:border-b-0 opacity-60">
                    <div className="min-w-0">
                      <p className="text-sm text-[var(--color-text-body)]">{tx.content || '대출 상환'}</p>
                      <p className="text-xs text-[var(--color-text-sub)]">
                        {formatDate(tx.date)}
                        {tx.fee > 0 ? ` · 원금 ${formatAmount(getLoanRepaymentPrincipal(tx))}원 · 이자 ${formatAmount(tx.fee)}원` : ''}
                      </p>
                    </div>
                    <span className="shrink-0 text-sm font-semibold text-[var(--color-expense)]">-{formatAmount(tx.amount)}원</span>
                  </div>
                ))}
              </>
            )}
          </>
        )}
      </div>
    </div>
  )
}

function SavingsDetail({ asset, transactions }: DetailProps) {
  const { savingsGoals } = useStore()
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
        {linkedGoals.length === 0 ? (
          <div className="px-4 py-6 text-center text-sm text-[var(--color-text-sub)]">
            연결된 저축 목표가 없습니다
          </div>
        ) : (
          linkedGoals.map(goal => {
            const pct = savingsProgress(goal.current_amount, goal.target_amount)
            return (
              <div key={goal.id} className="px-4 py-3 border-b border-[var(--color-border)] last:border-b-0 space-y-2">
                <div className="flex items-center justify-between">
                  <p className="text-sm font-medium text-[var(--color-text)]">{goal.name}</p>
                  {goal.target_date && (
                    <p className="text-xs text-[var(--color-text-sub)]">
                      {savingsDayLabel(goal.target_date)}
                    </p>
                  )}
                </div>
                <div className="h-1.5 rounded-full bg-[var(--color-border)] overflow-hidden">
                  <div className="h-full rounded-full bg-[var(--color-primary)] transition-all" style={{ width: `${pct}%` }} />
                </div>
                <div className="flex justify-between text-xs text-[var(--color-text-sub)]">
                  <span>{formatAmount(goal.current_amount)}원</span>
                  <span>{pct}% / {formatAmount(goal.target_amount)}원</span>
                </div>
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
  const isDebt = isDebtAssetType(asset.group_type)
  // 헤더 잔액 표기와 동일 규칙(부채는 절댓값)으로 잔액을 표시.
  const showBalance = (v: number) => formatBalance(isDebt ? getDebtBalance(v) : v)

  const cut = asset.balance_date
  const { rows: postRows, excluded: pre, baseline: baselineAmount } = assetHistory(asset, transactions)

  const deltaSpan = (delta: number) => {
    const sign = delta > 0 ? '+' : delta < 0 ? '-' : ''
    const color = delta > 0 ? 'text-[var(--color-income)]' : delta < 0 ? 'text-[var(--color-expense)]' : 'text-[var(--color-text-sub)]'
    return <span className={`text-sm font-semibold ${color}`}>{sign}{formatAmount(Math.abs(delta))}원</span>
  }

  return (
    <div className="bg-[var(--color-surface-sub)] rounded-2xl overflow-hidden">
      <div className="px-4 py-3 border-b border-[var(--color-border)]">
        <p className="text-sm font-semibold text-[var(--color-text)]">잔액 변동 이력</p>
      </div>

      {postRows.map(({ tx, delta, after }) => (
        <div key={tx.id} className="flex items-center justify-between gap-3 px-4 py-3 border-b border-[var(--color-border)]">
          <div className="min-w-0">
            <p className="text-sm text-[var(--color-text-body)] truncate">{tx.content || (tx.type === 'asset' ? '잔액 조정' : tx.type)}</p>
            <p className="text-xs text-[var(--color-text-sub)]">{formatDate(tx.date)}</p>
          </div>
          <div className="shrink-0 text-right">
            {deltaSpan(delta)}
            <p className="text-xs text-[var(--color-text-sub)]">잔액 {showBalance(after)}원</p>
          </div>
        </div>
      ))}

      {/* 기준선 행 — 시작점 */}
      <div className="flex items-center justify-between gap-3 px-4 py-3 bg-[var(--color-surface)]">
        <div className="min-w-0">
          <p className="text-sm font-medium text-[var(--color-text)]">초기 잔액</p>
          <p className="text-xs text-[var(--color-text-sub)]">
            {cut ? `기준일 ${formatDate(cut)}` : '기준일 없음'}
          </p>
        </div>
        <span className="shrink-0 text-sm font-semibold text-[var(--color-text)]">{showBalance(baselineAmount)}원</span>
      </div>

      {/* 기준일 이전 거래 — 잔액 미반영(참고) */}
      {pre.length > 0 && (
        <>
          <div className="px-4 py-2 border-t border-[var(--color-border)] bg-[var(--color-surface-sub)]">
            <p className="text-xs text-[var(--color-text-sub)]">기준일 이전 · 잔액 미반영</p>
          </div>
          {pre.map(tx => (
            <div key={tx.id} className="flex items-center justify-between gap-3 px-4 py-3 border-b border-[var(--color-border)] last:border-b-0 opacity-60">
              <div className="min-w-0">
                <p className="text-sm text-[var(--color-text-body)] truncate">{tx.content || (tx.type === 'asset' ? '잔액 조정' : tx.type)}</p>
                <p className="text-xs text-[var(--color-text-sub)]">{formatDate(tx.date)}</p>
              </div>
              {deltaSpan(assetBalanceDelta(tx, asset.id))}
            </div>
          ))}
        </>
      )}
    </div>
  )
}

export default function AssetDetailPage({ params }: Props) {
  const { id } = use(params)
  const router = useRouter()
  const { assets, ready } = useStore()
  const [sheetOpen, setSheetOpen] = useState(false)

  const asset = assets.find(a => a.id === id)
  const shouldRedirectToAssets = ready && asset && !asset.track_detail
  const { data: transactions, error, mutate } = useSWR<Transaction[]>(
    ready && asset?.track_detail ? ['asset-history', id, asset.balance_date, asset.balance] : null,
    () => fetcher<Transaction[]>(`/api/transactions?asset_id=${encodeURIComponent(id)}`),
  )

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
