import { assetBalanceDelta, balanceEffectAfterEdit, isDebtAssetType, transactionAffectsBalance, transactionAssetIds, validateTransactionInput } from '@/lib/finance'
import type { Asset, Transaction } from '@/lib/types'
import { MAX_WON } from '@/lib/won-input'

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

export type CheckpointChoice = 'included' | 'apply'
export type CheckpointChoices = Record<string, { cutoff: string; value: CheckpointChoice }>

// Use the same per-account decisions for the screen and the request. A transaction
// that hasn't been confirmed yet has no projected balance and cannot be submitted.
export function newTransactionSnapshot(
  fields: TransactionFields, date: string,
  assets: Pick<Asset, 'id' | 'name' | 'group_type' | 'balance_date' | 'balance'>[],
  choices: CheckpointChoices = {},
) {
  const paired = fields.type === 'transfer' || fields.type === 'loan_repayment'
  const ids = [...transactionAssetIds(fields)]
  if (!date || fields.amount <= 0 || ids.length !== (paired ? 2 : 1)) return null
  const rows = []
  const included: string[] = []
  const excluded: string[] = []
  for (const id of ids) {
    const asset = assets.find(a => a.id === id)
    if (!asset) return null
    const requiresChoice = !transactionAffectsBalance({ date }, asset)
    const answer = choices[id]
    const choice = requiresChoice && answer?.cutoff === asset.balance_date ? answer.value : undefined
    if (choice === 'included') included.push(id)
    if (choice === 'apply') excluded.push(id)
    const debt = isDebtAssetType(asset.group_type)
    const delta = choice === 'included' ? 0 : assetBalanceDelta(fields, id)
    const next = requiresChoice && !choice ? null : asset.balance + delta
    const error = next !== null && Math.abs(next) > MAX_WON ? '저장 후 잔액이 허용 범위를 벗어납니다.'
      : debt && next !== null && next > 0 ? '남은 부채보다 많이 상환할 수 없습니다.' : ''
    rows.push({
      asset, debt, requiresChoice, choice, error,
      change: next === null ? null : debt ? -delta : delta,
      balance: next === null ? null : debt ? Math.abs(next) : next,
    })
  }
  const needsChoice = rows.some(row => row.balance === null)
  const guard = needsChoice || rows.some(row => row.error) ? null : {
    expected_balance_dates: Object.fromEntries(rows.map(({ asset }) => [asset.id, asset.balance_date])),
    balance_included_asset_ids: included,
    balance_excluded_asset_ids: excluded,
  }
  return { rows, guard, needsChoice }
}

export type NewTransactionSnapshot = NonNullable<ReturnType<typeof newTransactionSnapshot>>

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

type DeleteAsset = Pick<Asset, 'id' | 'name' | 'group_type' | 'balance' | 'balance_date'>

// Freeze only the accounts shown to the user. A refresh while the dialog is open
// must not silently change the confirmation or the payload of a lost-response retry.
export function transactionDeleteSnapshot(previous: Transaction, assets: DeleteAsset[]) {
  if (previous.type === 'asset' && previous.content === '잔액 조정')
    return { previous, rows: [], guard: null, error: '잔액 조정은 삭제할 수 없습니다. 자산에서 기준 잔액을 다시 설정해주세요.' }

  const rows = []
  for (const id of transactionAssetIds(previous)) {
    const source = assets.find(a => a.id === id)
    if (!source) return { previous, rows: [], guard: null, error: '연결된 계좌를 불러오지 못했습니다. 닫고 다시 시도해주세요.' }
    const { name, group_type, balance, balance_date } = source
    const asset = { id, name, group_type, balance, balance_date }
    const included = !transactionAffectsBalance(previous, asset)
    const delta = included ? 0 : -assetBalanceDelta(previous, id)
    const next = balance + delta
    const debt = isDebtAssetType(group_type)
    const error = !Number.isSafeInteger(next) || Math.abs(next) > MAX_WON ? '삭제 후 잔액이 허용 범위를 벗어납니다.'
      : debt && next > 0 ? '삭제하면 부채가 0원 미만이 되어 삭제할 수 없습니다.' : ''
    rows.push({
      asset, debt, included, error,
      change: delta === 0 ? 0 : debt ? -delta : delta,
      balance: debt ? Math.abs(next) : next,
    })
  }
  const guard = rows.some(row => row.error) ? null : { previous, expected_assets: rows.map(row => row.asset) }
  return { previous, rows, guard, error: '' }
}

export type DeleteSnapshot = ReturnType<typeof transactionDeleteSnapshot>
