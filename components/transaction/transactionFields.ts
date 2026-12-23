import { assetBalanceDelta, balanceEffectAfterEdit, isDebtAssetType, transactionAffectsBalance, transactionAssetIds, validateTransactionInput } from '@/lib/finance'
import type { Asset, Transaction } from '@/lib/types'

export type TransactionFields = Pick<Transaction,
  'type' | 'amount' | 'category_id' | 'asset_id' | 'from_asset_id' | 'to_asset_id' | 'fee'
>

// 검증과 저장에 같은 값을 사용하고, 유형 변경으로 숨겨진 필드는 전송하지 않는다.
export function transactionFields(input: TransactionFields): TransactionFields {
  const paired = input.type === 'transfer' || input.type === 'loan_repayment'
  return {
    type: input.type,
    amount: input.amount,
    category_id: paired ? '' : input.category_id,
    asset_id: paired ? '' : input.asset_id,
    from_asset_id: paired ? input.from_asset_id : '',
    to_asset_id: paired ? input.to_asset_id : '',
    fee: paired ? input.fee : 0,
  }
}

// The server reverses the old entry before checking a repayment against the loan.
// A transaction already included in the checkpoint does not change that balance.
export function validateFormTransaction(
  fields: TransactionFields,
  date: string,
  assets: Pick<Asset, 'id' | 'group_type' | 'balance' | 'balance_date'>[],
  categories: Parameters<typeof validateTransactionInput>[2],
  old?: Transaction,
) {
  const validationAssets = fields.type === 'loan_repayment' ? assets.map(asset => {
    if (asset.id !== fields.to_asset_id) return asset
    if (!balanceEffectAfterEdit(date, asset, old)) return { ...asset, balance: undefined }
    const priorDelta = old && transactionAffectsBalance(old, asset) ? assetBalanceDelta(old, asset.id) : 0
    return { ...asset, balance: asset.balance - priorDelta }
  }) : assets
  return validateTransactionInput(fields, validationAssets, categories, old ? [old.category_id] : [])
}

// Take the dates from the same accounts used to render the preview, even when
// no checkpoint has been set yet. A missing account is not an empty date.
export function transactionEditSnapshot(
  old: Transaction, fields: TransactionFields,
  assets: Pick<Asset, 'id' | 'name' | 'group_type' | 'balance_date'>[],
) {
  const ids = transactionAssetIds(old, fields)
  const linked = assets.filter(asset => ids.has(asset.id))
  if (linked.length !== ids.size) return null
  return {
    linked,
    guard: { previous: old, expected_balance_dates: Object.fromEntries(linked.map(a => [a.id, a.balance_date])) },
  }
}

export type EditSnapshot = NonNullable<ReturnType<typeof transactionEditSnapshot>>

// The asset screen displays debt as an amount owed, so a repayment reduces it.
export function transactionBalanceChanges(
  { linked, guard: { previous: old } }: EditSnapshot, fields: TransactionFields, date: string,
) {
  if (!date || (date === old.date && fields.type === old.type && fields.amount === old.amount &&
      fields.fee === old.fee && fields.asset_id === old.asset_id &&
      fields.from_asset_id === old.from_asset_id && fields.to_asset_id === old.to_asset_id)) return []
  return linked.map(asset => {
    const before = transactionAffectsBalance(old, asset) ? assetBalanceDelta(old, asset.id) : 0
    const after = balanceEffectAfterEdit(date, asset, old) ? assetBalanceDelta(fields, asset.id) : 0
    const debt = isDebtAssetType(asset.group_type)
    return { asset, debt, change: debt ? before - after : after - before }
  })
}
