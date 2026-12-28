import { NextRequest, NextResponse } from 'next/server'
import { ownerApi } from '@/lib/ledger-api'
import { ledgerWrite, onlyFields } from '@/lib/ledger-service'
import { fail } from '@/lib/ledger-errors'
import { getDateInDisplayMonth } from '@/lib/monthStart'
import { recurringMonth, requireMonthStartDay } from '@/lib/recurring'
import { checkRecurringReplay, defaultApplyKey, saveRecurringEntry } from '../../application'
import { requireRecurringDay, templateRevision } from '../../validation'

export const dynamic = 'force-dynamic'

export const POST = ownerApi(async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params
  const body = await req.json().catch(() => null)
  if (!body || typeof body !== 'object' || Array.isArray(body))
    fail('INVALID_INPUT', '반복 거래 적용 월을 확인해주세요.')
  const { month, month_start_day, monthStartDay, revision: requestedRevision, ...balances } = body
  onlyFields(balances, ['expected_balance_dates', 'balance_included_asset_ids', 'balance_excluded_asset_ids'])
  const revision = templateRevision(requestedRevision)
  const start = month_start_day ?? monthStartDay ?? 1
  const day = typeof start === 'string' ? Number(start) : start
  requireMonthStartDay(day)
  if (typeof month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month))
    fail('INVALID_DATE', '유효한 회계월과 시작일이 필요합니다.')
  // Preserve the original request hash for retries from before versioning.
  const payload = revision === 0 ? { id, month, day, ...balances } : { id, month, day, revision, ...balances }
  const key = req.headers.get('idempotency-key') ?? await defaultApplyKey(payload)
  const result = await ledgerWrite('app.apply_recurring', key, payload, async tx => {
    const row = (await tx.execute({ sql: 'SELECT * FROM recurring_transactions WHERE id=?', args: [id] })).rows[0]
    if (!row) fail('NOT_FOUND', '반복 거래를 찾을 수 없습니다.')
    requireRecurringDay(row.day_of_month)
    const [year, m] = month.split('-').map(Number)
    const date = getDateInDisplayMonth(year, m, row.day_of_month, day)
    if (recurringMonth(date, day) !== month) fail('INVALID_DATE', '유효한 회계월을 입력해주세요.')
    const saved = await saveRecurringEntry(tx, key, { id, revision, month, startDay: day }, {
      ...balances, date, type: row.type, amount: row.amount, category_id: row.category_id, asset_id: row.asset_id,
      content: row.content, note: row.note, from_asset_id: row.from_asset_id, to_asset_id: row.to_asset_id, fee: row.fee,
    })
    return { ...saved, applied_month: month }
  })
  await checkRecurringReplay(result, id, month, day)
  return NextResponse.json(result, { status: 201 })
})
