import { ownerApi, requestKey } from '@/lib/ledger-api'
import { NextRequest, NextResponse } from 'next/server'
import db from '@/lib/db'
import { ledgerWrite, saveTransaction, withBalanceEffects } from '@/lib/ledger-service'
import { fail } from '@/lib/ledger-errors'
import { getDisplayMonth } from '@/lib/monthStart'
import { requireMonthStartDay } from '../recurring/validation'

export const dynamic = 'force-dynamic'

async function handleGET(req: NextRequest) {
  const { searchParams } = new URL(req.url)
  const year = searchParams.get('year')
  const month = searchParams.get('month')
  const assetId = searchParams.get('asset_id')

  let rows
  if (assetId) {
    rows = await db.execute({
      sql: `SELECT * FROM transactions WHERE asset_id=? OR from_asset_id=? OR to_asset_id=?
            ORDER BY date DESC, created_at DESC`,
      args: [assetId, assetId, assetId],
    })
  } else {
    const fromParam = searchParams.get('from')
    const toParam = searchParams.get('to')
    const from = fromParam ?? (year && month ? `${year}-${String(month).padStart(2, '0')}-01` : null)
    const to = toParam ?? (year && month ? `${year}-${String(month).padStart(2, '0')}-31` : null)
    if (from && to) {
      rows = await db.execute({
        sql: 'SELECT * FROM transactions WHERE date >= ? AND date <= ? ORDER BY date DESC, created_at DESC',
        args: [from, to],
      })
    } else {
      rows = await db.execute('SELECT * FROM transactions ORDER BY date DESC, created_at DESC')
    }
  }

  return NextResponse.json(await withBalanceEffects(rows.rows), { headers: { 'Cache-Control': 'no-store' } })
}

async function handlePOST(req: NextRequest) {
  const body = await req.json()
  const requestKeyValue = requestKey(req)
  const result = await ledgerWrite('app.create_transaction', requestKeyValue, body, async tx => {
    if (body.wishlist_id !== undefined) {
      const { wishlist_id, ...fields } = body
      if (typeof wishlist_id !== 'string' || !wishlist_id || fields.type !== 'expense' || fields.recurring_id !== undefined)
        fail('INVALID_INPUT', '위시리스트 항목은 지출로만 기록할 수 있습니다.')
      // Claim exactly one pending item. A rejected expense rolls back the completion too.
      const completed = await tx.execute({
        sql: 'UPDATE wishlist SET is_done=1 WHERE id=? AND is_done=0',
        args: [wishlist_id],
      })
      if (!completed.rowsAffected) fail('INVALID_TARGET', '이미 완료됐거나 삭제된 항목입니다. 위시리스트를 확인해주세요.')
      return saveTransaction(tx, requestKeyValue, fields)
    }
    if (body.recurring_id === undefined) return saveTransaction(tx, requestKeyValue, body)

    // A template can be edited before saving. Mark the month of the actual entry atomically.
    const { recurring_id, month_start_day, ...fields } = body
    requireMonthStartDay(month_start_day)
    if (typeof recurring_id !== 'string' || !recurring_id) fail('INVALID_TARGET', '반복 거래를 선택해주세요.')
    const saved = await saveTransaction(tx, requestKeyValue, fields)
    const { year, month } = getDisplayMonth(new Date(`${saved.transaction.date}T00:00:00`), month_start_day)
    const monthKey = `${year}-${String(month).padStart(2, '0')}`
    const updated = await tx.execute({
      sql: 'UPDATE recurring_transactions SET last_applied_month=? WHERE id=? AND enabled=1',
      args: [monthKey, recurring_id],
    })
    if (!updated.rowsAffected) fail('INVALID_TARGET', '사용할 수 없는 반복 거래입니다. 목록을 새로고침해주세요.')
    return saved
  })
  return NextResponse.json(result.transaction, { status: 201 })
}

export const GET = ownerApi(handleGET)
export const POST = ownerApi(handlePOST)
