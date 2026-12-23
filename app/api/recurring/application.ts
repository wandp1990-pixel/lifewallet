import db, { initDb } from '@/lib/db'
import { fail } from '@/lib/ledger-errors'
import { saveTransaction, type LedgerTx } from '@/lib/ledger-service'
import { checkTemplateRevision } from './validation'

// Clients without a request key used one stable key per month. After deletion
// use a fresh key without changing the historical receipt or any explicit key.
export async function defaultApplyKey(id: string, month: string, revision: number) {
  await initDb()
  const { rows } = await db.execute({
    sql: `SELECT COUNT(*) AS removed FROM recurring_entries e
          WHERE e.recurring_id=? AND e.month=?
            AND NOT EXISTS (SELECT 1 FROM transactions t WHERE t.id=e.transaction_id)`,
    args: [id, month],
  })
  const removed = Number(rows[0].removed)
  return 'recurring:' + id + ':' + month + (removed ? ':' + removed : '') + (revision ? ':v' + revision : '')
}

// A late retry should never make a deleted transaction appear saved again.
export async function checkRecurringReplay(result: Record<string, unknown>) {
  if (!result.duplicate) return
  const { id } = result.transaction as { id: string }
  const { rows } = await db.execute({ sql: 'SELECT id FROM transactions WHERE id=?', args: [id] })
  if (!rows.length) fail('CONFLICT', '이미 삭제된 거래입니다. 적용 상태를 다시 확인해주세요.')
}

// Both entry points run this inside ledgerWrite, after its same-request retry check.
export async function saveRecurringEntry(
  tx: LedgerTx, key: string, id: string, revision: number, month: string, fields: Record<string, unknown>,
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
  const saved = await saveTransaction(tx, key, fields)
  await tx.batch([
    {
      sql: 'INSERT INTO recurring_entries (transaction_id, recurring_id, month) VALUES (?,?,?)',
      args: [saved.transaction.id, id, month],
    },
    {
      sql: 'UPDATE recurring_transactions SET last_applied_month=? WHERE id=? AND last_applied_month<?',
      args: [month, id, month],
    },
  ])
  return saved
}
