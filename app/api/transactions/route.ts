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
