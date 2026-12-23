import { ledgerWrite } from '@/lib/ledger-service'
import { ownerApi, requestKey } from '@/lib/ledger-api'
import { NextRequest, NextResponse } from 'next/server'
import db, { initDb } from '@/lib/db'
import { fail } from '@/lib/ledger-errors'
import { generateId } from '@/lib/utils'
import { findGoal, goalFields, readGoalInput } from './input'

export const dynamic = 'force-dynamic'

async function handleGET() {
  await initDb()
  const rows = await db.execute('SELECT * FROM savings_goals ORDER BY created_at DESC')
  return NextResponse.json(rows.rows, { headers: { 'Cache-Control': 'no-store' } })
}

async function handlePOST(req: NextRequest) {
  const goal = goalFields(await readGoalInput(req))
  if (!goal.name) fail('INVALID_INPUT', '목표 이름을 입력해 주세요.')
  if (!goal.target_amount) fail('INVALID_AMOUNT', '목표 금액을 입력해 주세요.')

  const { name, target_amount } = goal
  const created = await ledgerWrite('app.create_savings_goal', requestKey(req), goal, async tx => {
    const assetId = goal.asset_id ?? ''
    const result = await tx.execute({
      sql: `INSERT INTO savings_goals (id,name,target_amount,current_amount,target_date,asset_id,memo,created_at)
            SELECT ?,?,?,?,?,?,?,?
            WHERE ?='' OR EXISTS (SELECT 1 FROM assets WHERE id=?)
            RETURNING id`,
      args: [generateId('sav'), name, target_amount, goal.current_amount ?? 0,
        goal.target_date ?? '', assetId, goal.memo ?? '', new Date().toISOString(), assetId, assetId],
    })
    if (!result.rows[0]) fail('INVALID_TARGET', '연결할 자산을 찾을 수 없습니다.')
    return { item: result.rows[0] }
  })
  // Older receipts contain the full row. Resolve its ID again to avoid replaying a stale amount.
  const { id } = created.item as { id: string }
  return NextResponse.json(await findGoal(id), { status: 201 })
}

export const GET = ownerApi(handleGET)
export const POST = ownerApi(handlePOST)
