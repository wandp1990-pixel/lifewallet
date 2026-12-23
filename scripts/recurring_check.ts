import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NextRequest } from 'next/server'
import { isRecurringApplied, recurringMonth } from '../lib/recurring'

async function main() {
  const dir = await mkdtemp(join(tmpdir(), 'lifewallet-recurring-'))
  process.env.TURSO_DATABASE_URL = `file:${join(dir, 'test.db')}`
  delete process.env.TURSO_AUTH_TOKEN
  process.env.WORK_MCP_TOKEN = 'local-fixture-only-owner-token-with-32-chars'
  const { default: db, initDb } = await import('../lib/db')
  const { GET, POST } = await import('../app/api/recurring/route')
  const { PATCH, DELETE } = await import('../app/api/recurring/[id]/route')
  const { POST: createTransaction } = await import('../app/api/transactions/route')
  const { POST: apply } = await import('../app/api/recurring/[id]/apply/route')
  const request = (body: object, method = 'POST') => new NextRequest('http://localhost/api/recurring', {
    method,
    headers: { authorization: 'Bearer ' + process.env.WORK_MCP_TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  try {
    await initDb()
    await db.execute('PRAGMA journal_mode=WAL')
    await db.execute("INSERT INTO assets (id,group_type,name,balance) VALUES ('bank','bank','bank',1000)")
    await db.execute("INSERT INTO categories (id,type,name) VALUES ('cat','expense','category')")
    const expense = { type: 'expense', amount: 100, content: 'expense', asset_id: 'bank', category_id: 'cat' }
    const created = await POST(request(expense))
    assert.equal(created.status, 201)
    const { id, day_of_month } = await created.json()
    assert.equal(day_of_month, 1)
    const context = { params: Promise.resolve({ id }) }
    const patchDay = (day: unknown) => PATCH(request({ day_of_month: day }, 'PATCH'), context)
    for (const day of [0, 32, 1.5, null, '2']) {
      assert.equal((await POST(request({ ...expense, day_of_month: day }))).status, 400)
      assert.equal((await patchDay(day)).status, 400)
    }
    const rows = (await db.execute('SELECT day_of_month FROM recurring_transactions')).rows
    assert.deepEqual(rows.map(r => r.day_of_month), [1])
    const edited = await patchDay(31)
    assert.equal(edited.status, 200)
    const { revision } = await edited.json()
    assert.equal(revision, 1)
    const applyMonth = (start: number) => apply(request({ month: '2024-02', month_start_day: start, revision }), context)
    assert.equal((await applyMonth(29)).status, 400)
    assert.equal((await db.execute('SELECT id FROM transactions')).rows.length, 0)
    assert.equal((await applyMonth(28)).status, 201)
    const retry = await applyMonth(28)
    assert.equal((await retry.json()).duplicate, true)
    const applied = (await db.execute('SELECT date FROM transactions')).rows
    assert.deepEqual(applied.map(r => r.date), ['2024-02-29'])

    const createFromTemplate = (templateId: string) => {
      const req = request({ ...expense, date: '2025-01-02', amount: 150, recurring_id: templateId, recurring_revision: revision, month_start_day: 25 })
      req.headers.set('idempotency-key', 'template-test-' + templateId)
      return createTransaction(req)
    }
    const balance = async () => (await db.execute("SELECT balance FROM assets WHERE id='bank'")).rows[0].balance
    const lastMonth = async () => (await db.execute('SELECT last_applied_month FROM recurring_transactions')).rows[0].last_applied_month
    assert.equal((await createFromTemplate('missing')).status, 400)
    assert.equal(await balance(), 900)
    assert.equal(await lastMonth(), '2024-02')
    assert.equal((await db.execute('SELECT id FROM transactions')).rows.length, 1)

    const saved = await createFromTemplate(id)
    assert.equal(saved.status, 201)
    assert.equal((await (await createFromTemplate(id)).json()).id, (await saved.json()).id)
    assert.equal(await lastMonth(), '2024-12')
    assert.equal(await balance(), 750)
    assert.equal((await db.execute('SELECT id FROM transactions')).rows.length, 2)

    const manual = (date: string, key: string, amount = 100) => {
      const req = request({ ...expense, date, amount, recurring_id: id, recurring_revision: revision, month_start_day: 25 })
      req.headers.set('idempotency-key', key)
      return createTransaction(req)
    }
    const home = (month: string, key?: string) => {
      const req = request({ month, month_start_day: 25, revision })
      if (key) req.headers.set('idempotency-key', key)
      return apply(req, context)
    }
    const readTemplate = async () => (await (await GET(new NextRequest('http://localhost/api/recurring', {
      headers: request({}).headers,
    }))).json())[0]
    const duplicate = async (response: Response) => {
      assert.equal(response.status, 400)
      assert.equal((await response.json()).error_detail.code, 'ALREADY_APPLIED')
    }
    // Home, template and independent requests share the same fiscal month.
    await duplicate(await manual('2025-01-24', 'another-client', 200))
    await duplicate(await home('2024-12'))
    await duplicate(await manual('2024-02-29', 'after-home'))
    assert.equal(await balance(), 750)

    assert.equal((await manual('2024-11-01', 'backfill')).status, 201)
    assert.equal(await lastMonth(), '2024-12')
    assert.equal((await manual('2024-11-01', 'backfill')).status, 201)
    await duplicate(await home('2024-10', 'different-key'))
    await duplicate(await manual('2024-10-25', 'duplicate-backfill'))
    assert.equal(await balance(), 650)
    const template = await readTemplate()
    assert.deepEqual(template.applied_months.sort(), ['2024-02', '2024-10', '2024-12'])
    assert.ok(isRecurringApplied(template, recurringMonth('2025-01-24', 25)))
    assert.ok(isRecurringApplied(template, recurringMonth('2024-11-03', 25)))
    assert.equal(isRecurringApplied(template, recurringMonth('2025-01-25', 25)), false)
    assert.equal((await PATCH(request({ last_applied_month: '2024-10', revision }, 'PATCH'), context)).status, 400)

    // Failure after claiming a month must not prevent a corrected entry.
    assert.equal((await manual('2025-01-25', 'invalid', 0)).status, 400)
    assert.equal(await lastMonth(), '2024-12')
    assert.equal(await balance(), 650)
    assert.deepEqual((await readTemplate()).applied_months.sort(), template.applied_months)
    const racing = await Promise.all([manual('2025-01-25', 'race'), home('2025-01')])
    assert.deepEqual(racing.map(r => r.status).sort(), [201, 400])
    await duplicate(racing.find(r => r.status === 400)!)
    assert.equal(await lastMonth(), '2025-01')
    assert.equal(await balance(), 550)
    assert.equal((await db.execute('SELECT id FROM transactions')).rows.length, 4)
    assert.equal((await db.execute('SELECT * FROM recurring_applications')).rows.length, 4)
    assert.equal((await home('2024-11')).status, 201)
    assert.equal(await lastMonth(), '2025-01')
    assert.equal(await balance(), 450)
    await duplicate(await manual('2024-12-24', 'past-after-home'))
    assert.equal((await DELETE(new NextRequest('http://localhost/api/recurring', {
      method: 'DELETE', headers: request({}).headers, body: JSON.stringify({ revision }),
    }), context)).status, 200)
    assert.equal((await db.execute('SELECT * FROM recurring_applications')).rows.length, 0)
    assert.equal((await db.execute('SELECT id FROM transactions')).rows.length, 5)
    assert.equal(await balance(), 450)
    console.log('Recurring month boundaries, backdating, duplicate prevention, races and rollback passed')
  } finally {
    db.close()
    await rm(dir, { recursive: true, force: true })
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
