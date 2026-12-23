import type { Asset, Transaction } from '@/lib/types'
import { formatNetFlow, todayStr } from '@/lib/utils'
import { dateBalanceChanges, type TransactionFields } from './transactionFields'

interface Props {
  original: Transaction
  fields: TransactionFields
  date: string
  assets: Asset[]
}

export default function DateBalancePreview({ original, fields, date, assets }: Props) {
  if (date === original.date || date > todayStr()) return null
  const changes = dateBalanceChanges(original, fields, date, assets)
  if (!changes.length) return null

  return (
    <div role="status" className="my-2 rounded-xl bg-[var(--color-surface-sub)] px-3 py-2.5 text-[13px]">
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
