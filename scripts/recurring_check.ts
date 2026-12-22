import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NextRequest } from 'next/server'

async function main() {
  const dir = await mkdtemp(join(tmpdir(), 'lifewallet-recurring-'))
  process.env.TURSO_DATABASE_URL = `file:${join(dir, 'test.db')}`
  delete process.env.TURSO_AUTH_TOKEN
  process.env.WORK_MCP_TOKEN = 'local-fixture-only-owner-token-with-32-chars'
  const { default: db, initDb } = await import('../lib/db')
  const { POST } = await import('../app/api/recurring/route')
  const { PATCH } = await import('../app/api/recurring/[id]/route')
  const { POST: createTransaction } = await import('../app/api/transactions/route')
  const { POST: apply } = await import('../app/api/recurring/[id]/apply/route')
  const request = (body: object, method = 'POST') => new NextRequest('http://localhost/api/recurring', {
    method,
    headers: { authorization: 'Bearer ' + process.env.WORK_MCP_TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  try {
    await initDb()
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
    assert.equal((await patchDay(31)).status, 200)
    const applyMonth = (start: number) => apply(request({ month: '2024-02', month_start_day: start }), context)
    assert.equal((await applyMonth(29)).status, 400)
    assert.equal((await db.execute('SELECT id FROM transactions')).rows.length, 0)
    assert.equal((await applyMonth(28)).status, 201)
    const retry = await applyMonth(28)
    assert.equal((await retry.json()).duplicate, true)
    const applied = (await db.execute('SELECT date FROM transactions')).rows
    assert.deepEqual(applied.map(r => r.date), ['2024-02-29'])

    const createFromTemplate = (templateId: string) => {
      const req = request({ ...expense, date: '2025-01-02', amount: 150, recurring_id: templateId, month_start_day: 25 })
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
    console.log('Recurring schedule, rollback and retry checks passed')
  } finally {
    db.close()
    await rm(dir, { recursive: true, force: true })
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
