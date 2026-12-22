import { ownerApi, requestKey } from '@/lib/ledger-api'
import { NextRequest, NextResponse } from 'next/server'
import db, { initDb } from '@/lib/db'
import { fail } from '@/lib/ledger-errors'
import { categoryRow, ledgerWrite, saveCategory, saveCategorySettings } from '@/lib/ledger-service'

export const dynamic = 'force-dynamic'

async function handleGET() {
  await initDb()
  const rows = await db.execute('SELECT * FROM categories ORDER BY type, is_system DESC, ord, id')
  return NextResponse.json(rows.rows.map(categoryRow))
}

async function readBody(req: NextRequest) {
  const body = await req.json().catch(() => null)
  if (!body || typeof body !== 'object' || Array.isArray(body))
    fail('INVALID_INPUT', '카테고리 정보를 확인해주세요.')
  return body
}

async function handlePOST(req: NextRequest) {
  const body = await readBody(req)
  const key = requestKey(req)
  const result = await ledgerWrite('app.create_category', key, body, tx => saveCategory(tx, key, body))
  return NextResponse.json(result.category, { status: 201 })
}

async function handlePATCH(req: NextRequest) {
  const body = await readBody(req)
  const key = requestKey(req)
  await ledgerWrite('app.category_settings', key, body, tx => saveCategorySettings(tx, key, body))
  // Return current server state even when retrying a committed save after a lost response.
  return handleGET()
}

export const GET = ownerApi(handleGET)
export const POST = ownerApi(handlePOST)
export const PATCH = ownerApi(handlePATCH)
