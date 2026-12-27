import { isDeepStrictEqual } from 'node:util'
import { NextRequest, NextResponse } from 'next/server'
import db, { initDb } from '@/lib/db'
import { ownerApi, requestKey } from '@/lib/ledger-api'
import { transactionAssetIds } from '@/lib/finance'
import { fail, validDate } from '@/lib/ledger-errors'
import type { Transaction } from '@/lib/types'
import { checkBalanceDates } from '../checkpoints'
import {
  ledgerWrite, saveTransaction, selectTransaction, deleteTransaction, withBalanceEffects, onlyFields, type LedgerTx,
} from '@/lib/ledger-service'

export const dynamic = 'force-dynamic'

type Context = { params: Promise<{ id: string }> }

async function handleGET(_: NextRequest, { params }: Context) {
  const { id } = await params
  await initDb()
  const result = await db.execute({ sql: 'SELECT * FROM transactions WHERE id = ?', args: [id] })
  if (!result.rows[0]) return NextResponse.json({ error: '해당 거래를 찾을 수 없습니다' }, { status: 404 })
  return NextResponse.json((await withBalanceEffects(result.rows))[0], { headers: { 'Cache-Control': 'no-store' } })
}

async function readBody(req: NextRequest) {
  const raw = await req.text()
  // Older clients send a DELETE with no body.
  if (req.method === 'DELETE' && !raw) return {}
  let body
  try { body = JSON.parse(raw) } catch { fail('INVALID_INPUT', '거래 정보를 확인해주세요.') }
  if (!body || typeof body !== 'object' || Array.isArray(body))
    fail('INVALID_INPUT', '거래 정보를 확인해주세요.')
  return body
}

// Compare inside the write transaction, after checking for an already committed retry.
async function checkedTransaction(
  tx: LedgerTx, id: string, previous: unknown,
  changes?: Record<string, unknown>, expectedDates?: unknown,
) {
  const current = await selectTransaction(tx, { transaction_id: id })
  const changed = previous !== undefined && !isDeepStrictEqual(current, previous)
  // Resetting a checkpoint also recalculates balance_effects. Only these flags can
  // be refreshed without overwriting edits made to the transaction in another tab.
  if (changed && (expectedDates === undefined || !previous || typeof previous !== 'object' ||
      !isDeepStrictEqual(current, { ...previous, balance_effects: current.balance_effects })))
    fail('CONFLICT', '다른 곳에서 거래가 변경됐습니다. 새로고침 후 다시 확인해주세요.')
  if (expectedDates !== undefined) {
    const ids = transactionAssetIds(current, { ...current, ...changes })
    await checkBalanceDates(tx, ids, expectedDates, { current, changed })
  }
  return current
}

async function handlePATCH(req: NextRequest, { params }: Context) {
  const { id } = await params
  const body = await readBody(req)
  const { previous, expected_balance_dates, ...changes } = body
  if (!Object.keys(changes).length) fail('INVALID_INPUT', '수정할 거래 정보를 입력해주세요.')
  const key = requestKey(req)
  const result = await ledgerWrite('app.update_transaction', key, { id, body }, async tx =>
    saveTransaction(tx, key, changes, await checkedTransaction(tx, id, previous, changes, expected_balance_dates)))
  const response = NextResponse.json(result.transaction)
  if (result.recurring_moved) response.headers.set('X-Recurring-Moved', '1')
  return response
}

async function checkedDeletion(tx: LedgerTx, id: string, previous: Transaction | undefined, expected: unknown) {
  if (expected === undefined) return checkedTransaction(tx, id, previous)
  // Validate the preview against the original links. A concurrent edit may have
  // moved the transaction to another account, which needs a new confirmation.
  const linked = previous && transactionAssetIds(previous)
  if (!linked || previous.id !== id || !Array.isArray(expected) || expected.length !== linked.size)
    fail('INVALID_INPUT', '삭제할 거래와 계좌별 잔액을 확인해주세요.')
  const byId = new Map<string, unknown>()
  for (const asset of expected) {
    if (!asset || !linked.has(asset.id) || byId.has(asset.id) ||
        typeof asset.name !== 'string' || typeof asset.group_type !== 'string' ||
        !Number.isSafeInteger(asset.balance) || (asset.balance_date !== '' && !validDate(asset.balance_date)))
      fail('INVALID_INPUT', '삭제할 거래의 계좌별 잔액과 기준일을 확인해주세요.')
    byId.set(asset.id, asset)
  }

  const current = await selectTransaction(tx, { transaction_id: id })
  const ids = [...transactionAssetIds(current)]
  const assets = ids.length ? (await tx.execute({
    sql: 'SELECT id, name, group_type, balance, balance_date FROM assets WHERE id IN (' + ids.map(() => '?').join(',') + ')',
    args: ids,
  })).rows.map(row => ({ ...row })) : []
  if (assets.length !== ids.length) fail('NOT_FOUND', '거래에 연결된 자산을 찾을 수 없습니다.')
  if (!isDeepStrictEqual(previous, current) || assets.some(asset => !isDeepStrictEqual(byId.get(String(asset.id)), asset)))
    fail('DELETE_CONFLICT', '거래 또는 계좌 정보가 변경됐습니다. 삭제 후 잔액을 다시 확인해주세요.',
      { transaction: current, assets })
  return current
}

async function handleDELETE(req: NextRequest, { params }: Context) {
  const { id } = await params
  const body = await readBody(req)
  onlyFields(body, ['previous', 'expected_assets'])
  const key = requestKey(req)
  const result = await ledgerWrite('app.delete_transaction', key, { id, ...body }, async tx =>
    deleteTransaction(tx, key, await checkedDeletion(tx, id, body.previous, body.expected_assets)))
  return NextResponse.json({ ok: true, ...result })
}

export const GET = ownerApi(handleGET)
export const PATCH = ownerApi(handlePATCH)
export const DELETE = ownerApi(handleDELETE)
