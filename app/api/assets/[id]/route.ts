import { isDeepStrictEqual } from 'node:util'
import { NextRequest, NextResponse } from 'next/server'
import { rowToAsset } from '@/lib/db'
import { isDebtAssetType } from '@/lib/finance'
import { ownerApi, requestKey } from '@/lib/ledger-api'
import { fail, koreaToday } from '@/lib/ledger-errors'
import {
  deleteAsset, ledgerWrite, onlyFields, requireRow, saveAsset, setCurrentAssetBalance, withBalanceEffects,
  withLedgerRead, type LedgerTx,
} from '@/lib/ledger-service'
import { assetResponse, readAssetInput } from '../asset-request'

type Context = { params: Promise<{ id: string }> }

// The balance, checkpoint and movements must all describe the same ledger
// revision, even if another tab writes between the list and detail requests.
async function handleGET(_: NextRequest, { params }: Context) {
  const { id } = await params
  const detail = await withLedgerRead(async tx => {
    const asset = rowToAsset(await requireRow(tx, 'assets', id))
    const { rows } = await tx.execute({
      sql: 'SELECT * FROM transactions WHERE asset_id=? OR from_asset_id=? OR to_asset_id=? ORDER BY date DESC, created_at DESC, id DESC',
      args: [id, id, id],
    })
    return { asset, transactions: await withBalanceEffects(rows, tx) }
  })
  return NextResponse.json(detail)
}

// 재시도 여부를 확인한 뒤 쓰기 트랜잭션 안에서만 비교한다.
// 화면에 전달된 JSON과 같은 형태로 비교한다 (잔액이 0인 부채의 -0 포함).
async function checkedAsset(tx: LedgerTx, id: string, previous: unknown) {
  const row = await requireRow(tx, 'assets', id)
  if (previous !== undefined && !isDeepStrictEqual(JSON.parse(JSON.stringify(rowToAsset(row))), previous))
    fail('CONFLICT', '다른 곳에서 자산 정보나 잔액이 바뀌었습니다. 창을 닫고 최신 내용을 확인해주세요.')
  return row
}

async function handlePATCH(req: NextRequest, { params }: Context) {
  const { id } = await params
  const body = await readAssetInput(req)
  const { previous, ...changes } = body
  if (!Object.keys(changes).length) fail('INVALID_INPUT', '수정할 자산 정보를 입력해주세요.')
  const key = requestKey(req)
  const result = await ledgerWrite('app.update_asset', key, { id, body }, async tx => {
    const old = await checkedAsset(tx, id, previous)
    const { balance, balance_date, ...info } = changes
    for (const field of ['start_date', 'end_date']) if (info[field] === null) info[field] = ''
    await saveAsset(tx, key, info, id)
    if (balance !== undefined || (balance_date !== undefined && balance_date !== old.balance_date)) {
      const current = isDebtAssetType(old.group_type) ? -Number(old.balance) : Number(old.balance)
      const date = balance_date === undefined || (balance_date === '' && !old.balance_date)
        ? koreaToday() : balance_date
      await setCurrentAssetBalance(tx, key, id, balance === undefined ? current : balance, date)
    }
    return { asset: rowToAsset(await requireRow(tx, 'assets', id)) }
  })
  return assetResponse(result)
}

async function handleDELETE(req: NextRequest, { params }: Context) {
  const { id } = await params
  const body = await readAssetInput(req)
  onlyFields(body, ['previous'])
  const key = requestKey(req)
  const result = await ledgerWrite('app.delete_assets', key, { id, ...body }, async tx => {
    if (body.previous !== undefined) await checkedAsset(tx, id, body.previous)
    return deleteAsset(tx, key, id)
  })
  return NextResponse.json(result)
}

export const GET = ownerApi(handleGET)
export const PATCH = ownerApi(handlePATCH)
export const DELETE = ownerApi(handleDELETE)
