'use client'

import { formatAmount, formatBalance } from '@/lib/utils'
import { getManagedBalances, getDebtBalance, isDebtAssetType } from '@/lib/finance'
import type { Asset } from '@/lib/types'

interface Props {
  assets: Asset[]
}

export default function AssetSummary({ assets }: Props) {
  const { totalAssets, totalDebt, managedBalance } = getManagedBalances(assets)
  const tracked = assets.filter(a => a.visible && a.track_detail)

  return (
    <div className="bg-[var(--color-surface)] border border-[var(--color-border)] rounded-2xl p-4">
      <p className="text-sm font-semibold text-[var(--color-text)] mb-3">현재 자산 현황</p>
      <p className="text-2xl font-bold text-[var(--color-text)] tabular-nums mb-1">
        {formatBalance(managedBalance)}원
      </p>
      <p className="text-xs text-[var(--color-text-sub)] mb-3">관리 잔액 (관리 자산 {formatBalance(totalAssets)}원 − 관리 부채 {formatAmount(totalDebt)}원)</p>
      {tracked.length > 0 && (
        <div className="space-y-1.5">
          {tracked.map(a => (
            <div key={a.id} className="flex justify-between text-sm">
              <span className="text-[var(--color-text-body)] truncate">{a.name}</span>
              <span className={`tabular-nums font-medium flex-shrink-0 ${isDebtAssetType(a.group_type) ? 'text-[var(--color-expense)]' : 'text-[var(--color-text)]'}`}>
                {formatBalance(isDebtAssetType(a.group_type) ? getDebtBalance(a.balance) : a.balance)}원
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
