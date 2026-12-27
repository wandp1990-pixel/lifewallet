import db, { initDb } from '@/lib/db'
import { fail } from '@/lib/ledger-errors'
import type { LedgerTx } from '@/lib/ledger-service'
import { saveNewTransaction } from '../transactions/checkpoints'
import { checkTemplateRevision } from './validation'

// Older clients omit a key. Reuse a matching live receipt, but never recycle
// a key whose transaction was deleted or moved to another fiscal month.
export async function defaultApplyKey(id: string, month: string, revision: number) {
  await initDb()
  const base = 'recurring:' + id + ':' + month
  const { rows } = await db.execute({
    sql: `SELECT l.request_id, e.month FROM ledger_requests l
          LEFT JOIN transactions t ON t.id=CASE WHEN json_valid(l.response_json)
            THEN json_extract(l.response_json, '$.transaction.id') END
          LEFT JOIN recurring_entries e ON e.transaction_id=t.id AND e.recurring_id=?
          WHERE l.request_id>=? AND l.request_id<?`,
    args: [id, base, base + '\uffff'],
  })
  const used = new Set<string>()
  for (const row of rows) {
    const key = String(row.request_id)
    const suffix = key.slice(base.length).match(/^(?::\d+)?(?::v(\d+))?$/)
    if (!suffix || Number(suffix[1] ?? 0) !== revision) continue
    if (row.month === month) return key
    used.add(key)
  }
  const version = revision ? ':v' + revision : ''
  let key = base + version
  for (let i = 1; used.has(key); i++) key = base + ':' + i + version
  return key
}

export async function checkRecurringReplay(result: Record<string, unknown>, templateId: string, month: string) {
  if (!result.duplicate) return
  const { id } = result.transaction as { id: string }
  const { rows } = await db.execute({
    sql: `SELECT e.month FROM transactions t
          JOIN recurring_entries e ON e.transaction_id=t.id WHERE t.id=? AND e.recurring_id=?`,
    args: [id, templateId],
  })
  if (rows[0]?.month !== month)
    fail('CONFLICT', '거래가 삭제되었거나 적용 월이 바뀌었습니다. 적용 상태를 다시 확인해주세요.')
}

// Both entry points run this inside ledgerWrite, after its same-request retry check.
export async function saveRecurringEntry(
  tx: LedgerTx, key: string,
  { id, revision, month, startDay }: { id: string; revision: number; month: string; startDay: number },
  fields: Record<string, unknown>,
) {
  // Only a matching template may claim the month, including when the form
  // intentionally overrides a field such as the amount for this one entry.
  const claim = await tx.execute({
    sql: `INSERT INTO recurring_applications (recurring_id, month)
          SELECT id, ? FROM recurring_transactions
          WHERE id=? AND revision=? AND enabled=1 AND last_applied_month<>?
          ON CONFLICT(recurring_id, month) DO NOTHING`,
    args: [month, id, revision, month],
  })
  if (!claim.rowsAffected) {
    const { rows } = await tx.execute({
      sql: 'SELECT enabled,revision FROM recurring_transactions WHERE id=?', args: [id],
    })
    if (rows[0]) checkTemplateRevision(rows[0].revision, revision)
    if (!rows[0]?.enabled) fail('INVALID_TARGET', '사용할 수 없는 반복 거래입니다. 목록을 새로고침해주세요.')
    fail('ALREADY_APPLIED', '해당 회계월에 이미 적용된 반복 거래입니다.')
  }
  const saved = await saveNewTransaction(tx, key, fields)
  await tx.batch([
    {
      sql: 'INSERT INTO recurring_entries (transaction_id, recurring_id, month, month_start_day) VALUES (?,?,?,?)',
      args: [saved.transaction.id, id, month, startDay],
    },
    {
      sql: 'UPDATE recurring_transactions SET last_applied_month=? WHERE id=? AND last_applied_month<?',
      args: [month, id, month],
    },
  ])
  return saved
}
