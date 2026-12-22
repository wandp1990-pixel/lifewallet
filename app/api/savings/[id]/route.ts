import { ownerApi } from '@/lib/ledger-api'
import { NextRequest, NextResponse } from 'next/server'
import db, { initDb } from '@/lib/db'
import { fail } from '@/lib/ledger-errors'
import { readGoalFields } from '../input'

async function handlePATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const body = await readGoalFields(req)
  await initDb()
  const assetId = body.asset_id ?? ''
  const updated = await db.execute({
    sql: `UPDATE savings_goals SET name=COALESCE(?,name), target_amount=COALESCE(?,target_amount),
          current_amount=COALESCE(?,current_amount), target_date=COALESCE(?,target_date),
          asset_id=COALESCE(?,asset_id), memo=COALESCE(?,memo)
          WHERE id=? AND (?='' OR EXISTS (SELECT 1 FROM assets WHERE id=?))
          RETURNING *`,
    args: [body.name ?? null, body.target_amount ?? null, body.current_amount ?? null,
      body.target_date ?? null, body.asset_id ?? null, body.memo ?? null, id, assetId, assetId],
  })
  if (!updated.rows[0]) {
    const existing = await db.execute({ sql: 'SELECT id FROM savings_goals WHERE id=?', args: [id] })
    if (!existing.rows[0]) fail('NOT_FOUND', '해당 목표를 찾을 수 없습니다.')
    fail('INVALID_TARGET', '연결할 자산을 찾을 수 없습니다.')
  }
  return NextResponse.json(updated.rows[0])
}

async function handleDELETE(_: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  await initDb()
  const deleted = await db.execute({ sql: 'DELETE FROM savings_goals WHERE id = ?', args: [id] })
  if (!deleted.rowsAffected) fail('NOT_FOUND', '해당 목표를 찾을 수 없습니다.')
  return NextResponse.json({ ok: true })
}

export const PATCH = ownerApi(handlePATCH)
export const DELETE = ownerApi(handleDELETE)
