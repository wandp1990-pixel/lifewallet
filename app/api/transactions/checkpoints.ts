import { transactionAssetIds } from '@/lib/finance'
import { fail, validDate } from '@/lib/ledger-errors'
import { saveTransaction, transactionInput, type LedgerTx } from '@/lib/ledger-service'
import type { Transaction } from '@/lib/types'

// Run inside ledgerWrite so an already committed request is replayed before this check.
export async function checkBalanceDates(
  tx: LedgerTx, assetIds: Set<string>, expectedDates: unknown,
  edit?: { current: Transaction; changed: boolean },
) {
  const ids = [...assetIds]
  if (!expectedDates || typeof expectedDates !== 'object' || Array.isArray(expectedDates) ||
      Object.keys(expectedDates).length !== ids.length ||
      ids.some(id => !Object.hasOwn(expectedDates, id)) ||
      Object.values(expectedDates).some(value => value !== '' && !validDate(value)))
    fail('INVALID_INPUT', '거래에 연결된 자산의 잔액 기준일을 확인해주세요.')
  const dates = expectedDates as Record<string, string>
  const { rows } = await tx.execute({
    sql: 'SELECT id, balance_date FROM assets WHERE id IN (' + ids.map(() => '?').join(',') + ')',
    args: ids,
  })
  if (rows.length !== ids.length) fail('NOT_FOUND', '거래에 연결된 자산을 찾을 수 없습니다.')
  if (edit?.changed || rows.some(row => row.balance_date !== dates[String(row.id)]))
    fail('CHECKPOINT_CONFLICT', '잔액 기준일 또는 반영 여부가 바뀌었습니다. 예상 변동을 확인한 뒤 다시 저장해주세요.',
      edit ? { balance_effects: edit.current.balance_effects } : {})
  return dates
}

export async function saveNewTransaction(
  tx: LedgerTx, key: string, { expected_balance_dates, ...data }: Record<string, unknown>,
) {
  if (expected_balance_dates !== undefined) {
    const { balance_included_asset_ids: included = [], balance_excluded_asset_ids: excluded = [], ...fields } = data
    const next = transactionInput(fields)
    const ids = transactionAssetIds(next)
    const dates = await checkBalanceDates(tx, ids, expected_balance_dates)
    // Only accounts at or before their checkpoint need a choice, exactly once each.
    const required = [...ids].filter(id => dates[id] && next.date <= dates[id])
    if (!Array.isArray(included) || !Array.isArray(excluded))
      fail('INVALID_INPUT', '잔액 포함 여부는 자산 ID 배열로 입력하세요.')
    const selected = new Set([...included, ...excluded])
    if (selected.size !== included.length + excluded.length ||
        selected.size !== required.length || required.some(id => !selected.has(id)))
      fail('INVALID_INPUT', '거래일이 기준일과 같거나 이전인 자산마다 잔액에 이미 포함된 거래인지 한 번씩 선택해주세요.')
  }
  return saveTransaction(tx, key, data)
}
