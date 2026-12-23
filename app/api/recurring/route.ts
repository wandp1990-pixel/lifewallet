import { ownerApi } from '@/lib/ledger-api'
import { NextRequest, NextResponse } from 'next/server'
import db, { initDb } from '@/lib/db'
import { rowToRecurring, saveTemplate } from './template'

export const dynamic = 'force-dynamic'

async function handleGET() {
  await initDb()
  const rows = await db.execute(`
    SELECT r.*, (SELECT group_concat(month) FROM recurring_applications WHERE recurring_id=r.id) AS months
    FROM recurring_transactions r ORDER BY r.day_of_month ASC, r.created_at ASC
  `)
  return NextResponse.json(rows.rows.map(rowToRecurring), { headers: { 'Cache-Control': 'no-store' } })
}

async function handlePOST(req: NextRequest) {
  return NextResponse.json(await saveTemplate(req), { status: 201 })
}

export const GET = ownerApi(handleGET)
export const POST = ownerApi(handlePOST)
