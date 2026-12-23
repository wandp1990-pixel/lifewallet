import { isDeepStrictEqual } from 'node:util'
import { NextRequest, NextResponse } from 'next/server'
import { ownerApi, requestKey } from '@/lib/ledger-api'
import { fail } from '@/lib/ledger-errors'
import { ledgerWrite, onlyFields, type LedgerTx } from '@/lib/ledger-service'
import { findGoal, goalFields, readGoalInput } from '../input'

type Context = { params: Promise<{ id: string }> }

// Check the snapshot inside the same write transaction, after replay detection.
async function checkGoal(tx: LedgerTx, id: string, previous: unknown) {
  const current = await findGoal(id, tx)
  if (previous !== undefined && !isDeepStrictEqual(previous, current)) {
    fail('CONFLICT', '다른 곳에서 저축 목표가 변경됐습니다. 창을 닫고 최신 내용을 확인해 주세요.')
  }
}

async function handlePATCH(req: NextRequest, { params }: Context) {
  const { id } = await params
  const { previous, ...input } = await readGoalInput(req)
  const fields = goalFields(input)
  await ledgerWrite('app.update_savings_goal', requestKey(req), { id, previous, fields }, async tx => {
    await checkGoal(tx, id, previous)
    const assetId = fields.asset_id ?? ''
    const updated = await tx.execute({
      sql: `UPDATE savings_goals SET name=COALESCE(?,name), target_amount=COALESCE(?,target_amount),
            current_amount=COALESCE(?,current_amount), target_date=COALESCE(?,target_date),
            asset_id=COALESCE(?,asset_id), memo=COALESCE(?,memo)
            WHERE id=? AND (?='' OR EXISTS (SELECT 1 FROM assets WHERE id=?))`,
      args: [fields.name ?? null, fields.target_amount ?? null, fields.current_amount ?? null,
        fields.target_date ?? null, fields.asset_id ?? null, fields.memo ?? null, id, assetId, assetId],
    })
    if (!updated.rowsAffected) fail('INVALID_TARGET', '연결할 자산을 찾을 수 없습니다.')
    return { ok: true }
  })
  return NextResponse.json(await findGoal(id))
}

async function handleDELETE(req: NextRequest, { params }: Context) {
  const { id } = await params
  const body = await readGoalInput(req)
  onlyFields(body, ['previous'])
  await ledgerWrite('app.delete_savings_goal', requestKey(req), { id, ...body }, async tx => {
    await checkGoal(tx, id, body.previous)
    await tx.execute({ sql: 'DELETE FROM savings_goals WHERE id=?', args: [id] })
    return { ok: true }
  })
  return NextResponse.json({ ok: true })
}

export const PATCH = ownerApi(handlePATCH)
export const DELETE = ownerApi(handleDELETE)
