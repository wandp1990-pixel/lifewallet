import { assetBalanceDelta, transactionAffectsBalance, validateTransactionInput } from '@/lib/finance'
import type { Asset, Transaction } from '@/lib/types'

type TransactionFields = Pick<Transaction,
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
    const balance_effects = old?.date === date ? old.balance_effects : undefined
    if (!transactionAffectsBalance({ date, balance_effects }, asset)) return { ...asset, balance: undefined }
    const priorDelta = old && transactionAffectsBalance(old, asset) ? assetBalanceDelta(old, asset.id) : 0
    return { ...asset, balance: asset.balance - priorDelta }
  }) : assets
  return validateTransactionInput(fields, validationAssets, categories, old ? [old.category_id] : [])
}
