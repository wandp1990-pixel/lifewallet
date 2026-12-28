import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { estimateLoanPayoff } from '../lib/finance'

async function main() {
  const dir = await mkdtemp(join(tmpdir(), 'lifewallet-loan-'))
  process.env.TURSO_DATABASE_URL = 'file:' + join(dir, 'test.db')
  delete process.env.TURSO_AUTH_TOKEN
  const { default: db } = await import('../lib/db')
  const { callWorkTool: call } = await import('../lib/work-tools')
  const day = (n: number) => '2025-01-' + String(n).padStart(2, '0')
  let seq = 0
  const write = (tool: string, args: Record<string, unknown>) =>
    call(tool, { ...args, request_id: 'loan-review-' + ++seq })

  try {
    for (const monthlyPayment of [500, 1000]) {
      const plan = estimateLoanPayoff({ balance: -100_000, annualInterestRate: 12, monthlyPayment })
      assert.equal(plan.status, 'payment_too_low')
      assert.equal(plan.firstPrincipalPayment, 0)
      assert.equal(plan.estimatedPayoffDate, '')
    }
    const bank = (await write('create_asset', {
      group_type: 'bank', name: 'Bank', balance: 500_000, balance_date: day(1),
    })).asset.id
    const loan = (await write('create_loan', {
      name: 'Loan', balance: 0, balance_date: day(1), principal: 100_000,
      interest_rate: 12, monthly_payment: 20_000, payment_day: 25,
    })).asset.id
    const draw = (n: number) => write('record_transfer', {
      date: day(n), amount: 100_000, from_asset_id: loan, to_asset_id: bank,
    })
    const pay = (n: number, principal: number, interest: number, choices = {}) =>
      write('record_loan_repayment', {
        date: day(n), principal_amount: principal, interest_amount: interest,
        from_asset_id: bank, loan_id: loan, ...choices,
      })
    const edit = (transaction_id: string, changes: object) => write('update_transaction', { transaction_id, changes })
    const remove = (transaction_id: string) => write('delete_transaction', { transaction_id })
    const balances = async (cash: number, owed: number) => {
      const read = async (asset_id: string) =>
        (await call('get_balances', { asset_id, as_of: day(31) })).balances[0].balance
      assert.deepEqual([await read(bank), await read(loan)], [cash, -owed])
      return estimateLoanPayoff({ balance: -owed, annualInterestRate: 12, monthlyPayment: 20_000,
        paymentDay: 25, fromDate: day(10) })
    }

    const first = (await draw(3)).transaction
    await balances(600_000, 100_000)
    await pay(4, 0, 2000)
    await balances(598_000, 100_000)
    const partial = (await pay(5, 20_000, 1000)).transaction
    await balances(577_000, 80_000)
    const early = (await pay(6, 30_000, 500)).transaction
    const estimate = await balances(546_500, 50_000)
    assert.equal(estimate.monthlyInterest, 500)
    assert.equal(estimate.firstPrincipalPayment, 19_500)
    assert.equal(estimate.estimatedMonths, 3)
    await assert.rejects(pay(7, 50_001, 0), { code: 'INVALID_TRANSACTION' })
    await assert.rejects(pay(7, 0, 0), { code: 'INVALID_AMOUNT' })
    const full = (await pay(7, 50_000, 500)).transaction
    const paid = await balances(496_000, 0)
    assert.equal(paid.status, 'paid_off')
    assert.equal(paid.estimatedPayoffDate, '')
    const { totals } = await call('query_ledger', { from: day(1), to: day(31) })
    assert.deepEqual([totals.loan_principal, totals.loan_interest], [100_000, 4000])
    await edit(full.id, { amount: 40_500 })
    assert.equal((await balances(506_000, 10_000)).estimatedMonths, 1)
    await remove(full.id)
    assert.deepEqual(await balances(546_500, 50_000), estimate)

    // A later advance cannot fund an earlier repayment. Each rejected write
    // must preserve the cash, principal, recorded effects and retry receipts.
    await draw(9)
    const snapshot = async () => Promise.all(['transactions', 'assets', 'ledger_balance_effects', 'ledger_audit', 'ledger_requests']
      .map(async table => (await db.execute('SELECT * FROM ' + table + ' ORDER BY rowid')).rows))
    const prior = await snapshot()
    await assert.rejects(pay(2, 1, 0), { code: 'INVALID_BALANCE' })
    await assert.rejects(edit(partial.id, { date: day(2) }), { code: 'INVALID_BALANCE' })
    await assert.rejects(edit(first.id, { amount: 49_999 }), { code: 'INVALID_BALANCE' })
    await assert.rejects(remove(first.id), { code: 'INVALID_BALANCE' })
    assert.deepEqual(await snapshot(), prior)
    await balances(646_500, 150_000)

    // Rebase both accounts, then edit an included payment and a separately
    // applied one. Only the latter may change the end-of-day amounts.
    for (const [asset_id, balance] of [[loan, 50_000], [bank, 546_500]] as const) {
      await write('set_asset_balance', { asset_id, balance, as_of: day(6) })
    }
    const baseline = await balances(646_500, 150_000)
    await edit(early.id, { amount: 31_500 })
    await remove(early.id)
    assert.deepEqual(await balances(646_500, 150_000), baseline)
    const extra = (await pay(5, 5000, 500, { balance_excluded_asset_ids: [bank, loan] })).transaction
    await balances(641_000, 145_000)
    await edit(extra.id, { amount: 10_500 })
    assert.equal((await balances(636_000, 140_000)).monthlyInterest, 1400)
    await remove(extra.id)
    assert.deepEqual(await balances(646_500, 150_000), baseline)
    // A same-day disbursement is available on that day.
    await pay(9, 150_000, 0)
    assert.equal((await balances(496_500, 0)).status, 'paid_off')
    console.log('Loan draw, repayment limits, day-end balances, edit/delete, checkpoints and payoff passed')
  } finally {
    db.close()
    await rm(dir, { recursive: true, force: true })
  }
}

main().catch(error => { console.error(error); process.exitCode = 1 })
