import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NextRequest } from 'next/server'
import { applyBudgetChanges, getBudgetChanges, getBudgetForMonth, type BudgetChange } from '../lib/budget'
import type { Budget } from '../lib/types'

async function main() {
  const dir = await mkdtemp(join(tmpdir(), 'lifewallet-budget-'))
  process.env.TURSO_DATABASE_URL = 'file:' + join(dir, 'test.db')
  delete process.env.TURSO_AUTH_TOKEN
  process.env.WORK_MCP_TOKEN = 'local-fixture-only-owner-token-with-32-chars'
  const { default: db, initDb } = await import('../lib/db')
  const { POST, PATCH, DELETE } = await import('../app/api/budget/route')
  const period = { year: 2025, month: 1 }
  const request = (body: object, method: string, key?: string) => new NextRequest('http://localhost/api/budget', {
    method,
    headers: {
      authorization: 'Bearer ' + process.env.WORK_MCP_TOKEN,
      'content-type': 'application/json',
      ...(key ? { 'idempotency-key': key } : {}),
    },
    body: JSON.stringify(body),
  })
  const patch = (changes: unknown[], key?: string) => PATCH(request({ ...period, changes }, 'PATCH', key))
  const read = async () => (await db.execute('SELECT * FROM budgets ORDER BY year,month,category_id')).rows as unknown as Budget[]
  try {
    await initDb()
    await db.executeMultiple(`
      INSERT INTO categories (id,type,name,budget_excluded) VALUES
        ('a','expense','A',0),('b','expense','B',0),('c','expense','C',0),
        ('d','expense','D',1),('e','income','E',0);
      INSERT INTO budgets VALUES (2024,12,'a',200),(2024,12,'b',300),(2025,1,'a',400),(2025,1,'c',500);
    `)
    const original = await read()
    const changes = getBudgetChanges(new Map([
      ['a', { previous: 400, value: '' }],
      ['b', { previous: null, value: '0' }],
      ['c', { previous: 500, value: '1,000' }],
      ['untouched', { previous: 90, value: '90' }],
    ]))
    assert.equal(changes.length, 3)
    for (const value of ['-1', '1.5', '1e4', '1,2', 'abc']) {
      assert.throws(() => getBudgetChanges(new Map([['a', { previous: null, value }]])))
    }
    for (const bad of [
      { ...changes[1], category_id: 'd' }, { ...changes[1], category_id: 'e' },
      { ...changes[1], amount: false }, { ...changes[1], amount: -1 }, { ...changes[1], amount: 1.5 },
      { ...changes[1], amount: 1e20 }, { ...changes[2], previous: 99 }, changes[0],
    ]) {
      assert.equal((await patch([changes[0], bad])).status, 400)
      assert.deepEqual(await read(), original)
    }

    // Force a failure after a delete and an insert, inside the actual write transaction.
    await db.execute("CREATE TRIGGER stop_update BEFORE UPDATE ON budgets BEGIN SELECT RAISE(ABORT, 'test'); END")
    assert.equal((await patch(changes, 'batch-1')).status, 500)
    assert.deepEqual(await read(), original)
    await db.execute('DROP TRIGGER stop_update')
    assert.equal((await patch(changes, 'batch-1')).status, 200)
    assert.equal((await patch(changes, 'batch-1')).status, 200)
    const after = await read()
    assert.deepEqual(after, applyBudgetChanges(original, 2025, 1, changes))
    assert.equal(getBudgetForMonth(after, 'a', 2025, 1), 200)
    assert.equal(getBudgetForMonth(after, 'b', 2025, 1), 0)
    assert.equal(getBudgetForMonth(after, 'c', 2025, 1), 1000)

    const one = { ...period, category_id: 'a', amount: 800 }
    assert.deepEqual(await (await POST(request(one, 'POST'))).json(), one)
    assert.equal((await POST(request({ ...one, amount: null }, 'POST'))).status, 400)
    assert.equal((await POST(request({ ...one, category_id: 'd' }, 'POST'))).status, 400)
    const stale: BudgetChange = { category_id: 'a', previous: 400, amount: 100 }
    assert.equal((await patch([stale])).status, 400)
    assert.equal(getBudgetForMonth(await read(), 'a', 2025, 1), 800)
    assert.equal((await DELETE(request(one, 'DELETE'))).status, 200)
    assert.deepEqual(await read(), after)
    console.log('Budget draft, validation, rollback, retry and conflict checks passed')
  } finally {
    db.close()
    await rm(dir, { recursive: true, force: true })
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
