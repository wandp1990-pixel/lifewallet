import { ownerApi } from '@/lib/ledger-api'
import { NextRequest, NextResponse } from 'next/server'
import db, { initDb } from '@/lib/db'
import { requireMonthStartDay } from '@/lib/recurring'
import { recurringPeriods } from '@/lib/recurring-periods'
import { rowToRecurring, saveTemplate } from './template'

export const dynamic = 'force-dynamic'

async function handleGET(req: NextRequest) {
  const day = new URL(req.url).searchParams.get('month_start_day')
  const startDay = day === null ? undefined : Number(day)
  if (startDay !== undefined) requireMonthStartDay(startDay)
  const periods = recurringPeriods(startDay)
  await initDb()
  const rows = await db.execute({
    sql: `${periods.sql}
          SELECT r.*, group_concat(DISTINCT p.month) AS months, MAX(p.month) AS latest
          FROM recurring_transactions r LEFT JOIN periods p ON p.recurring_id = r.id
          GROUP BY r.id ORDER BY r.day_of_month ASC, r.created_at ASC`,
    args: periods.args,
  })
  return NextResponse.json(rows.rows.map(rowToRecurring), { headers: { 'Cache-Control': 'no-store' } })
}

async function handlePOST(req: NextRequest) {
  return NextResponse.json(await saveTemplate(req), { status: 201 })
}

export const GET = ownerApi(handleGET)
export const POST = ownerApi(handlePOST)
