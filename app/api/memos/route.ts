import { ownerApi } from '@/lib/ledger-api'
import { NextRequest, NextResponse } from 'next/server'
import db, { initDb } from '@/lib/db'
import { rowToMemo, saveMemo } from './memo'

export const dynamic = 'force-dynamic'

async function handleGET() {
  await initDb()
  const rows = await db.execute('SELECT * FROM memos ORDER BY pinned DESC, date DESC, created_at DESC')
  return NextResponse.json(rows.rows.map(rowToMemo))
}

async function handlePOST(req: NextRequest) {
  return NextResponse.json(await saveMemo(req), { status: 201 })
}

export const GET = ownerApi(handleGET)
export const POST = ownerApi(handlePOST)
