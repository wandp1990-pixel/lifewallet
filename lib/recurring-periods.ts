import type { Transaction } from '@libsql/client'
import { fail } from './ledger-errors'

// The cutoff is a local preference. Project live entries into the reader's
// periods without rewriting history. An unlinked legacy marker has no date.
export function recurringPeriods(startDay?: number, templateId?: string) {
  const scope = templateId === undefined ? '' : 'WHERE recurring_id = ?'
  const ids = templateId === undefined ? [] : [templateId]
  return {
    sql: `WITH live AS (
            SELECT e.recurring_id, e.month, e.transaction_id, t.date
            FROM recurring_entries e JOIN transactions t ON t.id = e.transaction_id
            ${scope}
          ), markers AS (
            SELECT recurring_id, month FROM recurring_applications ${scope}
            UNION
            SELECT id, last_applied_month FROM recurring_transactions
            WHERE last_applied_month <> '' ${templateId === undefined ? '' : 'AND id = ?'}
          ), periods AS (
            SELECT recurring_id, transaction_id, date,
                   COALESCE(strftime('%Y-%m', date, ?), month) AS month
            FROM live
            UNION ALL
            SELECT a.recurring_id, NULL, NULL, a.month
            FROM markers a
            WHERE NOT EXISTS (
              SELECT 1 FROM live l WHERE l.recurring_id = a.recurring_id AND l.month = a.month
            )
          )`,
    args: [...ids, ...ids, ...ids, startDay === undefined ? null : `-${startDay - 1} days`],
  }
}

// Writers are serialized by ledgerWrite. Different cutoffs can give two
// distinct periods the same stored label, so the label alone is not a lock.
export async function claimRecurringPeriod(
  tx: Transaction, id: string, month: string, startDay?: number,
  options: { movingId?: string; legacyRestoreDate?: string } = {},
) {
  const periods = recurringPeriods(startDay, id)
  const taken = await tx.execute({
    sql: `${periods.sql}
          SELECT 1 FROM periods WHERE (month = ? OR date = ?)
            AND transaction_id IS NOT ? LIMIT 1`,
    args: [...periods.args, month, options.legacyRestoreDate ?? null, options.movingId ?? ''],
  })
  if (taken.rows.length)
    fail('ALREADY_APPLIED', `${month} 회계월에 같은 반복 거래가 이미 있습니다.`)
  await tx.execute({
    sql: 'INSERT INTO recurring_applications (recurring_id,month) VALUES (?,?) ON CONFLICT DO NOTHING',
    args: [id, month],
  })
}
