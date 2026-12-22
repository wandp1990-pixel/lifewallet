import { requireMonthStartDay, requireRecurringDay } from '../../validation'
import { NextRequest, NextResponse } from 'next/server'
import { ownerApi } from '@/lib/ledger-api'
import { ledgerWrite, saveTransaction } from '@/lib/ledger-service'
import { fail } from '@/lib/ledger-errors'
import { getDateInDisplayMonth } from '@/lib/monthStart'
export const dynamic = 'force-dynamic'

export const POST = ownerApi(async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params
  const body = await req.json().catch(() => null)
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail('INVALID_INPUT', '반복 거래 적용 월을 확인해주세요.')
  const month = body.month
  const start = body.month_start_day ?? body.monthStartDay ?? 1
  const day = typeof start === 'string' ? Number(start) : start
  requireMonthStartDay(day)
  if (typeof month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) fail('INVALID_DATE','유효한 회계월과 시작일이 필요합니다.')
  const key = req.headers.get('idempotency-key') ?? 'recurring:' + id + ':' + month
  const result = await ledgerWrite('app.apply_recurring', key, {id,month,day}, async tx => {
    const row = (await tx.execute({sql:'SELECT * FROM recurring_transactions WHERE id=?',args:[id]})).rows[0]
    if (!row) fail('NOT_FOUND','반복 거래를 찾을 수 없습니다.')
    if (!row.enabled || row.last_applied_month === month) fail('INVALID_TARGET','비활성 또는 이미 적용된 반복 거래입니다.')
    requireRecurringDay(row.day_of_month)
    const [year,m] = month.split('-').map(Number)
    const date = getDateInDisplayMonth(year,m,row.day_of_month,day)
    const transaction = await saveTransaction(tx,key,{date,type:row.type,amount:row.amount,category_id:row.category_id,asset_id:row.asset_id,content:row.content,note:row.note,from_asset_id:row.from_asset_id,to_asset_id:row.to_asset_id,fee:row.fee})
    await tx.execute({sql:'UPDATE recurring_transactions SET last_applied_month=? WHERE id=?',args:[month,id]})
    return {...transaction,applied_month:month}
  })
  return NextResponse.json(result,{status:201})
})
