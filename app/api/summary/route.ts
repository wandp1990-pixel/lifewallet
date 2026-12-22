import { ownerApi } from '@/lib/ledger-api'
import { NextRequest, NextResponse } from 'next/server'
import db, { initDb } from '@/lib/db'
import { transactionRange } from '@/lib/transaction-range'
import { getOutflowAmount } from '@/lib/finance'
import type { Transaction } from '@/lib/types'

export const dynamic = 'force-dynamic'

async function handleGET(req: NextRequest) {
  const { searchParams } = new URL(req.url)
  const range = transactionRange(searchParams)
  if (!range) {
    return NextResponse.json({ error: '조회 기간을 선택해주세요.' }, { status: 400 })
  }

  await initDb()
  const rows = await db.execute({
    sql: `SELECT type, amount, fee FROM transactions WHERE date >= ? AND date <= ?`,
    args: [range.from, range.to],
  })

  const values = rows.rows as unknown as Pick<Transaction, 'type' | 'amount' | 'fee'>[]
  const income = values.filter(row => row.type === 'income').reduce((sum, row) => sum + row.amount, 0)
  const expense = values.filter(row => row.type === 'expense').reduce((sum, row) => sum + row.amount, 0)
  const outflow = getOutflowAmount(values)

  return NextResponse.json(
    { income, expense, outflow },
    { headers: { 'Cache-Control': 'no-store' } }
  )
}

export const GET = ownerApi(handleGET)
