import db from '@/lib/db'
import { fail, money, validDate } from '@/lib/ledger-errors'
import type { LedgerTx } from '@/lib/ledger-service'
import type { SavingsGoal } from '@/lib/types'

type GoalFields = Omit<SavingsGoal, 'id' | 'created_at'>

export async function readGoalInput(req: Request): Promise<Record<string, unknown>> {
  const raw = await req.text()
  if (req.method === 'DELETE' && !raw) return {}
  let body
  try { body = JSON.parse(raw) } catch { fail('INVALID_INPUT', '저축 목표 정보를 확인해 주세요.') }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    fail('INVALID_INPUT', '저축 목표 정보를 확인해 주세요.')
  }

  return body
}

export function goalFields(body: Record<string, unknown>): Partial<GoalFields> {
  const fields: Partial<GoalFields> = {}
  for (const key of ['name', 'target_date', 'asset_id', 'memo'] as const) {
    const value = body[key]
    if (value === undefined) continue
    if (typeof value !== 'string') fail('INVALID_INPUT', '저축 목표 입력 형식을 확인해 주세요.')
    fields[key] = value.trim()
  }
  if (fields.name === '') fail('INVALID_INPUT', '목표 이름을 입력해 주세요.')
  if (fields.target_date && !validDate(fields.target_date)) {
    fail('INVALID_DATE', '올바른 목표 날짜를 입력해 주세요.')
  }
  if (body.target_amount !== undefined) fields.target_amount = money(body.target_amount, '목표 금액', 1)
  if (body.current_amount !== undefined) fields.current_amount = money(body.current_amount, '현재 금액')
  if (!Object.keys(fields).length) fail('INVALID_INPUT', '저축 목표 정보를 입력해 주세요.')
  return fields
}

export async function findGoal(id: string, client: LedgerTx | typeof db = db) {
  const { rows } = await client.execute({ sql: 'SELECT * FROM savings_goals WHERE id=?', args: [id] })
  if (!rows[0]) fail('NOT_FOUND', '해당 목표를 찾을 수 없습니다.')
  return { ...rows[0] }
}
