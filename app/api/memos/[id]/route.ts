import { ownerApi, requestKey } from '@/lib/ledger-api'
import { NextRequest, NextResponse } from 'next/server'
import { ledgerWrite, onlyFields } from '@/lib/ledger-service'
import { fail } from '@/lib/ledger-errors'
import { findMemo, readMemoInput, saveMemo } from '../memo'

async function handlePATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return NextResponse.json(await saveMemo(req, id))
}

async function handleDELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const body = await readMemoInput(req)
  onlyFields(body, ['previous'])
  await ledgerWrite('app.delete_memo', requestKey(req), { id, ...body }, async tx => {
    if (body.previous !== undefined) await findMemo(id, tx, body.previous)
    const deleted = await tx.execute({ sql: 'DELETE FROM memos WHERE id=?', args: [id] })
    if (!deleted.rowsAffected) fail('NOT_FOUND', '해당 메모를 찾을 수 없습니다.')
    return { ok: true }
  })
  return NextResponse.json({ ok: true })
}

export const PATCH = ownerApi(handlePATCH)
export const DELETE = ownerApi(handleDELETE)
