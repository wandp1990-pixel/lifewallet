import { fail } from '@/lib/ledger-errors'
import type { LedgerTx } from '@/lib/ledger-service'

// Both entry points run this inside ledgerWrite, after its same-request retry check.
// A failed transaction (including a failed balance update) also releases the month.
export async function claimRecurringMonth(tx: LedgerTx, id: string, month: string) {
  const claim = await tx.execute({
    sql: `INSERT INTO recurring_applications (recurring_id, month)
          SELECT id, ? FROM recurring_transactions
          WHERE id=? AND enabled=1 AND last_applied_month<>?
          ON CONFLICT(recurring_id, month) DO NOTHING`,
    args: [month, id, month],
  })
  if (!claim.rowsAffected) {
    const { rows } = await tx.execute({
      sql: 'SELECT enabled FROM recurring_transactions WHERE id=?', args: [id],
    })
    if (!rows[0]?.enabled) fail('INVALID_TARGET', '사용할 수 없는 반복 거래입니다. 목록을 새로고침해주세요.')
    fail('ALREADY_APPLIED', '해당 회계월에 이미 적용된 반복 거래입니다.')
  }
  await tx.execute({
    sql: 'UPDATE recurring_transactions SET last_applied_month=? WHERE id=? AND last_applied_month<?',
    args: [month, id, month],
  })
}
