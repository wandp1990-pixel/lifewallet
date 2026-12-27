import { useEffect, useRef, type RefObject } from 'react'
import { formatBalance, formatNetFlow, todayStr } from '@/lib/utils'
import type { Asset } from '@/lib/types'
import type { CheckpointChoice, DeleteSnapshot, NewTransactionSnapshot } from './transactionFields'
import { transactionBalanceChanges, type EditSnapshot, type TransactionFields } from './transactionFields'

interface Props {
  snapshot: EditSnapshot
  fields: TransactionFields
  date: string
  refreshed: boolean
}

export default function TransactionBalancePreview({ snapshot, fields, date, refreshed }: Props) {
  const preview = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (refreshed) preview.current?.scrollIntoView({ block: 'center' })
  }, [refreshed])
  if (date > todayStr()) return null
  const changes = transactionBalanceChanges(snapshot, fields, date)
  if (!changes.length) return null

  return (
    <div ref={preview} role="status" className="my-2 rounded-xl bg-[var(--color-surface-sub)] px-3 py-2.5 text-[13px]">
      <p className="mb-1 font-semibold text-[var(--color-text)]">저장 시 예상 변동</p>
      {changes.map(({ asset, debt, change }) => (
        <div key={asset.id} className="flex flex-wrap items-baseline justify-between gap-x-3 py-1">
          <div className="min-w-0 break-words">
            <p>{asset.name} {debt ? '부채' : '잔액'}</p>
            {asset.balance_date && <p className="text-xs text-[var(--color-text-sub)]">기준일 {asset.balance_date}</p>}
          </div>
          <span className="font-medium tabular-nums">{change ? formatNetFlow(change) : '변동 없음'}</span>
        </div>
      ))}
    </div>
  )
}

interface NewPreviewProps {
  snapshot: NewTransactionSnapshot
  choose: (asset: Pick<Asset, 'id' | 'balance_date'>, choice: CheckpointChoice) => void
  previewRef: RefObject<HTMLDivElement | null>
  refreshed: boolean
}

export function NewTransactionPreview({ snapshot, choose, previewRef, refreshed }: NewPreviewProps) {
  useEffect(() => {
    if (refreshed) previewRef.current?.scrollIntoView({ block: 'center' })
  }, [refreshed, previewRef])
  return (
    <div ref={previewRef} role="status" className="my-2 rounded-xl bg-[var(--color-surface-sub)] px-3 py-2.5 text-[13px]">
      <p className="font-semibold text-[var(--color-text)]">저장 시 예상 변동</p>
      {snapshot.rows.map(({ asset, debt, requiresChoice, choice, error, change, balance }) => (
        <div key={asset.id} className="mt-2 space-y-1.5 border-t border-[var(--color-border)] pt-2">
          <div className="flex flex-wrap items-baseline justify-between gap-x-2">
            <span className="min-w-0 break-words font-medium">{asset.name} {debt ? '부채' : '잔액'}</span>
            {change !== null && !error && (
              <span className="tabular-nums">{change ? formatNetFlow(change) : '변동 없음'}</span>
            )}
          </div>
          {requiresChoice && (
            <div role="group" aria-label={asset.name + ' 기준 잔액 반영 여부'}>
              <p className="text-xs text-[var(--color-text-sub)]">
                {asset.balance_date} 기준 잔액에 이 거래가 포함됐나요?
              </p>
              <div className="mt-2 grid grid-cols-2 gap-2">
                {(['included', 'apply'] as const).map(value => (
                  <button key={value} type="button" aria-pressed={choice === value}
                    onClick={() => choose(asset, value)}
                    className={`min-h-11 rounded-xl border px-1 font-medium ${choice === value
                      ? 'border-[var(--color-primary)] bg-[var(--color-primary)] text-white'
                      : 'border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)]'}`}>
                    {value === 'included' ? '이미 포함' : '새로 반영'}
                  </button>
                ))}
              </div>
            </div>
          )}
          {error ? <p className="text-[var(--color-expense)]">{error}</p> : balance !== null && (
            <p className="flex flex-wrap items-baseline justify-between gap-x-2">
              <span className="text-[var(--color-text-sub)]">예상 {debt ? '부채' : '잔액'}</span>
              <span className="font-semibold tabular-nums">{formatBalance(balance)}원</span>
            </p>
          )}
        </div>
      ))}
    </div>
  )
}

export function DeleteTransactionPreview({ rows }: Pick<DeleteSnapshot, 'rows'>) {
  if (!rows.length) return null
  return (
    <div className="mt-3 rounded-xl bg-[var(--color-surface-sub)] px-3 text-[13px] text-[var(--color-text)]">
      <p className="pt-2.5 font-semibold">삭제 후 예상 변동</p>
      {rows.map(({ asset, debt, included, change, balance, error }) => (
        <div key={asset.id} className="space-y-1 py-2.5 not-last:border-b not-last:border-[var(--color-border)]">
          <div className="flex flex-wrap items-baseline justify-between gap-x-2">
            <span className="min-w-0 font-medium">{asset.name}</span>
            {!error && <span className="tabular-nums">{change ? formatNetFlow(change) : '변동 없음'}</span>}
          </div>
          {(asset.balance_date || included) && (
            <p className="text-xs text-[var(--color-text)]/80">
              {included ? `${asset.balance_date} 기준 잔액에 이미 포함` : `기준일 ${asset.balance_date}`}
            </p>
          )}
          {error ? <p role="alert" className="text-[var(--color-expense-strong)]">{error}</p> : (
            <div className="flex flex-wrap items-baseline justify-between gap-x-2">
              <span className="text-[var(--color-text)]/80">예상 {debt ? '부채' : '잔액'}</span>
              <span className="font-semibold tabular-nums">{formatBalance(balance)}원</span>
            </div>
          )}
        </div>
      ))}
    </div>
  )
}
