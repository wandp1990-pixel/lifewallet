import { ownerApi, requestKey } from '@/lib/ledger-api'
import { NextRequest, NextResponse } from 'next/server'
import db, { initDb } from '@/lib/db'
import { fail, money } from '@/lib/ledger-errors'
import { ledgerWrite } from '@/lib/ledger-service'
import { BUDGET_CARRY_MONTHS } from '@/lib/budget'

export const dynamic = 'force-dynamic'

function integer(value: unknown) {
  return typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value
}

function parseChange(value: unknown, batch: boolean) {
  if (!value || typeof value !== 'object') fail('INVALID_INPUT', '예산 항목을 확인해주세요.')
  const row = value as Record<string, unknown>
  const categoryId = typeof row.category_id === 'string' ? row.category_id.trim() : ''
  if (!categoryId) fail('INVALID_INPUT', '카테고리를 선택해주세요.')
  // Only an explicit null in a batch (or a DELETE) removes a monthly override.
  const amount = row.amount === null ? null : money(integer(row.amount), '예산')
  const previous = batch && row.previous !== null ? money(row.previous, '기존 예산') : null
  const previousFallback = batch && row.previousFallback !== undefined
    ? row.previousFallback === null ? null : money(row.previousFallback, '이월 예산')
    : undefined
  return { categoryId, amount, previous, previousFallback }
}

async function handleGET() {
  await initDb()
  const rows = await db.execute('SELECT * FROM budgets')
  return NextResponse.json(rows.rows, { headers: { 'Cache-Control': 'no-store' } })
}

async function save(req: NextRequest, method: 'POST' | 'DELETE' | 'PATCH') {
  const body = await req.json().catch(() => null)
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail('INVALID_INPUT', '예산 정보를 확인해주세요.')
  const year = integer(body.year)
  const month = integer(body.month)
  if (typeof year !== 'number' || !Number.isInteger(year) || year < 2000 || year > 2100)
    fail('INVALID_DATE', '연도를 확인해주세요.')
  if (typeof month !== 'number' || !Number.isInteger(month) || month < 1 || month > 12)
    fail('INVALID_DATE', '월을 확인해주세요.')

  const batch = method === 'PATCH'
  if (method === 'POST' && body.amount === null) fail('INVALID_AMOUNT', '예산 금액을 확인해주세요.')
  const items: unknown[] = batch ? body.changes : [method === 'DELETE' ? { ...body, amount: null } : body]
  if (!Array.isArray(items) || !items.length) fail('INVALID_INPUT', '저장할 예산이 없습니다.')
  const changes = items.map(item => parseChange(item, batch))
  if (new Set(changes.map(c => c.categoryId)).size !== changes.length)
    fail('INVALID_INPUT', '같은 카테고리를 두 번 변경할 수 없습니다.')

  const result = await ledgerWrite('app.budget.' + method, requestKey(req), body, async tx => {
    const period = year * 12 + month
    const current = await tx.execute({
      sql: `SELECT c.id, c.visible, c.budget_excluded, b.amount,
              (SELECT p.amount FROM budgets p WHERE p.category_id=c.id
               AND p.year BETWEEN ? AND ? AND p.year * 12 + p.month BETWEEN ? AND ?
               ORDER BY p.year DESC, p.month DESC LIMIT 1) AS fallback
            FROM categories c LEFT JOIN budgets b
              ON b.category_id=c.id AND b.year=? AND b.month=?
            WHERE c.type='expense'`,
      args: [year - Math.ceil(BUDGET_CARRY_MONTHS / 12), year, period - BUDGET_CARRY_MONTHS, period - 1, year, month],
    })
    const categories = new Map(current.rows.map(row => [row.id, row]))
    const statements = changes.map(({ categoryId, amount, previous, previousFallback }) => {
      const category = categories.get(categoryId)
      if (method !== 'DELETE' && (!category || !category.visible || category.budget_excluded))
        fail('INVALID_TARGET', '예산 대상인 지출 카테고리만 변경할 수 있습니다.')
      const directChanged = category?.amount !== previous && category?.amount !== amount
      const fallbackChanged = (previous === null || amount === null) &&
        previousFallback !== undefined && category?.fallback !== previousFallback
      if (batch && (directChanged || fallbackChanged))
        fail('CONFLICT', '다른 곳에서 예산이 변경됐습니다. 최신 금액을 확인해주세요.')
      return amount === null
        ? { sql: 'DELETE FROM budgets WHERE year=? AND month=? AND category_id=?', args: [year, month, categoryId] }
        : {
            sql: `INSERT INTO budgets (year,month,category_id,amount) VALUES (?,?,?,?)
                  ON CONFLICT(year,month,category_id) DO UPDATE SET amount=excluded.amount`,
            args: [year, month, categoryId, amount],
          }
    })
    await tx.batch(statements)
    return { ok: true }
  })
  if (batch) return NextResponse.json({ ok: result.ok })
  const { categoryId, amount } = changes[0]
  const key = { year, month, category_id: categoryId }
  return NextResponse.json(method === 'DELETE' ? { ...key, ok: true } : { ...key, amount })
}

export const GET = ownerApi(handleGET)
export const POST = ownerApi(req => save(req, 'POST'))
export const DELETE = ownerApi(req => save(req, 'DELETE'))
export const PATCH = ownerApi(req => save(req, 'PATCH'))
