import db, { initDb } from '@/lib/db'
import { fail } from '@/lib/ledger-errors'
import { recurringMonth } from '@/lib/recurring'
import { claimRecurringPeriod } from '@/lib/recurring-periods'
import { ledgerPayloadHash, type LedgerTx } from '@/lib/ledger-service'
import { saveNewTransaction } from '../transactions/checkpoints'
import { checkTemplateRevision } from './validation'

// Older clients omit a key. Reuse a matching live receipt, but never recycle
// a key whose transaction was deleted or moved to another fiscal month.
export async function defaultApplyKey(payload: { id: string; month: string; day: number; revision?: number }) {
  const { id, month, day, revision = 0 } = payload
  await initDb()
  const base = 'recurring:' + id + ':' + month
  const { rows } = await db.execute({
    sql: `SELECT l.request_id, l.payload_hash, e.month, t.date FROM ledger_requests l
          LEFT JOIN transactions t ON t.id=CASE WHEN json_valid(l.response_json)
            THEN json_extract(l.response_json, '$.transaction.id') END
          LEFT JOIN recurring_entries e ON e.transaction_id=t.id AND e.recurring_id=?
          WHERE l.request_id>=? AND l.request_id<?`,
    args: [id, base, base + '\uffff'],
  })
  const hash = ledgerPayloadHash('app.apply_recurring', payload)
  const used = new Set<string>()
  for (const row of rows) {
    const key = String(row.request_id)
    const suffix = key.slice(base.length).match(/^(?::\d+)?(?::v(\d+))?(?::d\d+)?$/)
    if (!suffix || Number(suffix[1] ?? 0) !== revision) continue
    if (row.month === month && row.payload_hash === hash &&
        recurringMonth(String(row.date), day) === month) return key
    used.add(key)
  }
  // Separate simultaneous keyless requests that have distinct cutoff days.
  const version = (revision ? ':v' + revision : '') + ':d' + day
  let key = base + version
  for (let i = 1; used.has(key); i++) key = base + ':' + i + version
  return key
}

export async function checkRecurringReplay(result: Record<string, unknown>, templateId: string, month: string, startDay: number) {
  if (!result.duplicate) return
  const { id } = result.transaction as { id: string }
  const { rows } = await db.execute({
    sql: `SELECT e.month, t.date FROM transactions t
          JOIN recurring_entries e ON e.transaction_id=t.id WHERE t.id=? AND e.recurring_id=?`,
    args: [id, templateId],
  })
  if (rows[0]?.month !== month || recurringMonth(String(rows[0].date), startDay) !== month)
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
  const { rows } = await tx.execute({
    sql: 'SELECT enabled,revision FROM recurring_transactions WHERE id=?', args: [id],
  })
  if (rows[0]) checkTemplateRevision(rows[0].revision, revision)
  if (!rows[0]?.enabled) fail('INVALID_TARGET', '사용할 수 없는 반복 거래입니다. 목록을 새로고침해주세요.')
  await claimRecurringPeriod(tx, id, month, startDay)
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
