import { fail, money, validDate } from '@/lib/ledger-errors'
import type { SavingsGoal } from '@/lib/types'

type GoalFields = Omit<SavingsGoal, 'id' | 'created_at'>

export async function readGoalFields(req: Request): Promise<Partial<GoalFields>> {
  const body = await req.json().catch(() => null)
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    fail('INVALID_INPUT', '저축 목표 정보를 확인해 주세요.')
  }

  const fields: Partial<GoalFields> = {}
  for (const key of ['name', 'target_date', 'asset_id', 'memo'] as const) {
    if (body[key] === undefined) continue
    if (typeof body[key] !== 'string') fail('INVALID_INPUT', '저축 목표 입력 형식을 확인해 주세요.')
    fields[key] = body[key].trim()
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
