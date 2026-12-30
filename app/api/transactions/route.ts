import { isDeepStrictEqual } from 'node:util'
import { ownerApi, requestKey } from '@/lib/ledger-api'
import { NextRequest, NextResponse } from 'next/server'
import db, { initDb } from '@/lib/db'
import { transactionFilter } from '@/lib/transaction-range'
import { ledgerWrite, withBalanceEffects, withLedgerRead } from '@/lib/ledger-service'
import type { Transaction } from '@/lib/types'
import { saveNewTransaction } from './checkpoints'
import { fail, ledgerDate } from '@/lib/ledger-errors'
import { recurringMonth, requireMonthStartDay } from '@/lib/recurring'
import { checkRecurringReplay, saveRecurringEntry } from '../recurring/application'
import { templateRevision } from '../recurring/validation'

export const dynamic = 'force-dynamic'

async function handleGET(req: NextRequest) {
  const { searchParams } = new URL(req.url)
  const { where, args } = transactionFilter(searchParams)
  await initDb()
  const rows = await db.execute({
    sql: 'SELECT * FROM transactions' + where + ' ORDER BY date DESC, created_at DESC, id DESC',
    args,
  })
  return NextResponse.json(await withBalanceEffects(rows.rows), { headers: { 'Cache-Control': 'no-store' } })
}

async function handlePOST(req: NextRequest) {
  const body = await req.json().catch(() => null)
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail('INVALID_INPUT', '거래 정보를 확인해주세요.')
  const requestKeyValue = requestKey(req)
  const result = await ledgerWrite('app.create_transaction', requestKeyValue, body, async tx => {
    if (body.wishlist_id !== undefined) {
      const { wishlist_id, wishlist_revision = 0, ...fields } = body
      if (typeof wishlist_id !== 'string' || !wishlist_id || fields.type !== 'expense' || fields.recurring_id !== undefined)
        fail('INVALID_INPUT', '위시리스트 항목은 지출로만 기록할 수 있습니다.')
      if (!Number.isSafeInteger(wishlist_revision) || wishlist_revision < 0)
        fail('INVALID_INPUT', '위시리스트 항목의 버전을 확인해주세요.')
      // An old draft must not claim the item again after completion and reopening.
      const completed = await tx.execute({
        sql: 'UPDATE wishlist SET is_done=1, revision=revision+1 WHERE id=? AND is_done=0 AND revision=?',
        args: [wishlist_id, wishlist_revision],
      })
      if (!completed.rowsAffected) fail('CONFLICT', '위시리스트가 변경됐습니다. 기존 지출을 확인한 뒤 항목을 다시 열어주세요.')
      return saveNewTransaction(tx, requestKeyValue, fields)
    }
    if (body.recurring_id === undefined) return saveNewTransaction(tx, requestKeyValue, body)

    // A template can be edited before saving. Mark the month of the actual entry atomically.
    const { recurring_id, recurring_revision, month_start_day, ...fields } = body
    requireMonthStartDay(month_start_day)
    if (typeof recurring_id !== 'string' || !recurring_id) fail('INVALID_TARGET', '반복 거래를 선택해주세요.')
    const month = recurringMonth(ledgerDate(fields.date, 'date'), month_start_day)
    return saveRecurringEntry(tx, requestKeyValue, {
      id: recurring_id, revision: templateRevision(recurring_revision), month, startDay: month_start_day,
    }, fields)
  })
  // A receipt proves the original purchase, not that its expense is still unchanged.
  if (body.wishlist_id !== undefined && result.duplicate) {
    const saved = result.transaction as Transaction
    await withLedgerRead(async tx => {
      const { rows } = await tx.execute({ sql: 'SELECT * FROM transactions WHERE id=?', args: [saved.id] })
      if (!rows.length) fail('CONFLICT', '구매 지출이 이미 삭제됐습니다. 새 지출은 만들지 않았습니다.')
      const [current] = await withBalanceEffects(rows, tx)
      if (!isDeepStrictEqual(current, saved))
        fail('CONFLICT', '저장한 구매 지출이 변경됐습니다. 내역에서 현재 거래를 확인해주세요.')
    })
  }
  if (body.recurring_id !== undefined && result.duplicate)
    await checkRecurringReplay(result, body.recurring_id, recurringMonth(body.date, body.month_start_day), body.month_start_day)
  return NextResponse.json(result.transaction, { status: 201 })
}

export const GET = ownerApi(handleGET)
export const POST = ownerApi(handlePOST)
