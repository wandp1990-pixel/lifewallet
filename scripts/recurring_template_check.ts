import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NextRequest } from 'next/server'

async function main() {
  const dir = await mkdtemp(join(tmpdir(), 'lifewallet-template-'))
  process.env.TURSO_DATABASE_URL = 'file:' + join(dir, 'test.db')
  delete process.env.TURSO_AUTH_TOKEN
  process.env.WORK_MCP_TOKEN = 'local-fixture-only-owner-token-with-32-chars'
  const { default: db, initDb } = await import('../lib/db')
  const { GET, POST } = await import('../app/api/recurring/route')
  const { PATCH, DELETE } = await import('../app/api/recurring/[id]/route')
  const request = (method: string, body?: unknown, key?: string) => new NextRequest('http://localhost/api/recurring', {
    method,
    headers: {
      authorization: 'Bearer ' + process.env.WORK_MCP_TOKEN,
      'content-type': 'application/json',
      ...(key && { 'idempotency-key': key }),
    },
    body: JSON.stringify(body),
  })
  const list = async () => (await GET(request('GET'))).json()
  try {
    await initDb()
    await db.executeMultiple(`
      INSERT INTO categories (id,type,name) VALUES ('food','expense','Food');
      INSERT INTO assets (id,group_type,name,balance) VALUES ('cash','cash','Cash',1000);
    `)
    const expense = { type: 'expense', amount: 100, category_id: 'food', asset_id: 'cash', note: 'fixture note' }
    const create = () => POST(request('POST', expense, 'create'))
    // Losing the receipt write must roll back the template insert as well.
    await db.execute("CREATE TRIGGER stop_receipt BEFORE INSERT ON ledger_requests BEGIN SELECT RAISE(ABORT, 'test'); END")
    assert.equal((await create()).status, 500)
    assert.deepEqual(await list(), [])
    await db.execute('DROP TRIGGER stop_receipt')
    const created = await create()
    assert.equal(created.status, 201)
    const original = await created.json()
    assert.deepEqual(await (await create()).json(), original)
    assert.equal((await POST(request('POST', { ...expense, amount: 50 }, 'create'))).status, 400)
    const context = { params: Promise.resolve({ id: original.id }) }
    const patch = (body: unknown, key?: string) => PATCH(request('PATCH', body, key), context)
    for (const invalid of [
      { amount: '100' }, { amount: false }, { amount: 0 }, { amount: 1.5 }, { amount: 1e20 },
      { type: 'other' }, { category_id: 'missing' }, { fee: '0' }, { fee: -1 }, { fee: 10 },
      { enabled: 'false' }, { note: {} }, { day_of_month: 1.1 },
    ]) {
      assert.equal((await POST(request('POST', { ...expense, ...invalid }))).status, 400)
      assert.equal((await patch(invalid)).status, 400)
    }
    for (const invalid of [null, [], {}, { last_applied_month: '2025-13' }])
      assert.equal((await patch(invalid)).status, 400)
    assert.deepEqual(await list(), [original])
    assert.equal((await patch({ amount: 200 }, 'edit')).status, 200)
    const latest = await (await patch({ amount: 300, last_applied_month: '2025-01' })).json()
    assert.deepEqual(latest, { ...original, amount: 300, last_applied_month: '2025-01' })
    assert.deepEqual(await (await create()).json(), latest)
    assert.deepEqual(await (await patch({ amount: 200 }, 'edit')).json(), latest)
    await db.execute("UPDATE recurring_transactions SET category_id='',asset_id=''")
    assert.equal((await (await patch({ enabled: false })).json()).enabled, false)
    assert.equal((await patch({ enabled: true })).status, 400)
    const remove = () => DELETE(request('DELETE', undefined, 'delete'), context)
    assert.equal((await remove()).status, 200)
    assert.equal((await remove()).status, 200)
    assert.equal((await create()).status, 404)
    assert.equal((await patch({ amount: 200 }, 'edit')).status, 404)
    assert.deepEqual(await list(), [])
    const receipts = await db.execute('SELECT response_json FROM ledger_requests')
    for (const row of receipts.rows) assert.doesNotMatch(String(row.response_json), /fixture note/)
    assert.equal((await db.execute('SELECT balance FROM assets')).rows[0].balance, 1000)
    assert.equal((await db.execute('SELECT id FROM transactions')).rows.length, 0)
    console.log('Recurring template validation, retry, rollback and detached template checks passed')
  } finally {
    db.close()
    await rm(dir, { recursive: true, force: true })
  }
}

main().catch(error => { console.error(error); process.exitCode = 1 })
