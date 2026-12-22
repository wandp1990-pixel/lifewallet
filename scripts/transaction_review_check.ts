import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NextRequest } from 'next/server'

async function main() {
  const dir = await mkdtemp(join(tmpdir(), 'lifewallet-transaction-review-'))
  process.env.TURSO_DATABASE_URL = 'file:' + join(dir, 'test.db')
  delete process.env.TURSO_AUTH_TOKEN
  process.env.WORK_MCP_TOKEN = 'local-fixture-only-owner-token-with-32-chars'
  const { default: db, initDb } = await import('../lib/db')
  const { POST } = await import('../app/api/transactions/route')
  const { GET, PATCH, DELETE } = await import('../app/api/transactions/[id]/route')
  const request = (method: string, body?: unknown, key?: string) => new NextRequest('http://localhost/api/transactions', {
    method,
    headers: {
      authorization: 'Bearer ' + process.env.WORK_MCP_TOKEN,
      'content-type': 'application/json',
      ...(key && { 'idempotency-key': key }),
    },
    body: JSON.stringify(body),
  })
  const balance = async () => (await db.execute("SELECT balance FROM assets WHERE id='cash'")).rows[0].balance
  try {
    await initDb()
    await db.executeMultiple(`
      INSERT INTO categories (id,type,name) VALUES ('food','expense','Food');
      INSERT INTO assets (id,group_type,name,balance) VALUES ('cash','cash','Cash',1000);
    `)
    const payload = { type: 'expense', date: '2025-01-03', asset_id: 'cash', category_id: 'food', amount: 100 }
    const first = await POST(request('POST', payload))
    assert.equal(first.status, 201)
    const { id } = await first.json()
    const context = { params: Promise.resolve({ id }) }
    const read = async () => (await GET(request('GET'), context)).json()
    const original = await read()
    const change = () => PATCH(request('PATCH', { previous: original, amount: 250 }, 'change'), context)
    assert.equal((await change()).status, 200)
    assert.equal((await change()).status, 200)
    const latest = await read()
    assert.equal(latest.amount, 250)
    for (const invalid of [null, [], {}, { previous: original, amount: 400 }, { previous: latest, amount: -10 }]) {
      assert.equal((await PATCH(request('PATCH', invalid), context)).status, 400)
    }
    assert.equal((await DELETE(request('DELETE', { previous: original }), context)).status, 400)
    assert.deepEqual(await read(), latest)
    assert.equal(await balance(), 750)
    const remove = () => DELETE(request('DELETE', { previous: latest }, 'remove'), context)
    assert.equal((await remove()).status, 200)
    assert.equal((await remove()).status, 200)
    assert.equal((await GET(request('GET'), context)).status, 404)
    assert.equal(await balance(), 1000)

    const legacy = await (await POST(request('POST', payload))).json()
    const legacyContext = { params: Promise.resolve({ id: legacy.id }) }
    assert.equal((await PATCH(request('PATCH', { amount: 10 }), legacyContext)).status, 200)
    assert.equal(await balance(), 990)
    assert.equal((await DELETE(request('DELETE'), legacyContext)).status, 200)
    assert.equal(await balance(), 1000)
    console.log('Transaction stale edits, deletes, retries, balances and legacy calls passed')
  } finally {
    db.close()
    await rm(dir, { recursive: true, force: true })
  }
}

main().catch(error => { console.error(error); process.exitCode = 1 })
