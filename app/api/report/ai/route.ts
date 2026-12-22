import { ownerApi } from '@/lib/ledger-api'
import { fail } from '@/lib/ledger-errors'
import { NextResponse } from 'next/server'
import db, { initDb } from '@/lib/db'
import { queryPeriod, reportPeriod } from '../period'
import { storeAnalysis } from './storage'

export const dynamic = 'force-dynamic'

export const GET = ownerApi(async req => {
  const { year, month } = queryPeriod(req)
  await initDb()
  const { rows } = await db.execute({
    sql: 'SELECT * FROM ai_reports WHERE year=? AND month=?',
    args: [year, month],
  })
  return NextResponse.json(rows[0] ?? null)
})

export const PUT = ownerApi(async req => {
  const body = await req.json().catch(() => null)
  const { year, month } = reportPeriod(body)
  if (typeof body.content !== 'string' || !body.content.trim()) {
    fail('INVALID_INPUT', '저장할 분석 내용을 입력해 주세요.')
  }
  return NextResponse.json(await storeAnalysis(year, month, body.content))
})

export const DELETE = ownerApi(async req => {
  const { year, month } = queryPeriod(req)
  await initDb()
  await db.execute({
    sql: 'DELETE FROM ai_reports WHERE year=? AND month=?',
    args: [year, month],
  })
  return NextResponse.json({ ok: true })
})
