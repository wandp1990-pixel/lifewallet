import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NextRequest } from 'next/server'

async function main() {
  const dir = await mkdtemp(join(tmpdir(), 'lifewallet-wish-'))
  process.env.TURSO_DATABASE_URL = 'file:' + join(dir, 'test.db')
  delete process.env.TURSO_AUTH_TOKEN
  process.env.WORK_MCP_TOKEN = 'local-fixture-only-owner-token-with-32-chars'
  const { default: db, initDb } = await import('../lib/db')
  const { POST, GET } = await import('../app/api/wishlist/route')
  const { PATCH, DELETE } = await import('../app/api/wishlist/[id]/route')
  const { POST: record } = await import('../app/api/transactions/route')
  function request(method: string, body?: object, key?: string) {
    return new NextRequest('http://localhost/api/wishlist', {
      method,
      headers: {
        authorization: 'Bearer ' + process.env.WORK_MCP_TOKEN, 'Content-Type': 'application/json',
        ...(key ? { 'Idempotency-Key': key } : {}),
      },
      body: JSON.stringify(body),
    })
  }
  const list = async () => (await GET(request('GET'))).json()
  const snapshot = async () => [
    (await list())[0]?.is_done,
    (await db.execute('SELECT id FROM transactions')).rows.length,
    (await db.execute("SELECT balance FROM assets WHERE id='a'")).rows[0].balance,
  ]
  try {
    await initDb()
    await db.execute("INSERT INTO assets (id,group_type,name,balance) VALUES ('a','bank','a',5000)")
    await db.execute("INSERT INTO categories (id,type,name) VALUES ('c','expense','c')")
    const create = () => POST(request('POST', { name: '  wish ', price: 2000 }, 'create-wish'))
    const item = await (await create()).json()
    assert.equal(item.name, 'wish')
    assert.equal((await (await create()).json()).id, item.id)
    const context = { params: Promise.resolve({ id: item.id }) }
    const patch = (body: object) => PATCH(request('PATCH', body), context)
    for (const bad of [
      { price: -1 }, { name: ' ' }, { priority: 4 }, { type: 'other' },
      { price: 1.5 }, { target_date: '2025-02-29' }, { is_done: 'false' },
    ]) {
      assert.equal((await patch(bad)).status, 400)
      assert.equal((await POST(request('POST', { name: 'x', ...bad }))).status, 400)
    }
    assert.deepEqual(await list(), [item])
    assert.equal((await patch({ is_done: true })).status, 200)
    assert.deepEqual(await snapshot(), [true, 0, 5000])
    await patch({ is_done: false })
    const expense = { wishlist_id: item.id, date: '2025-01-02', type: 'expense', amount: 1500, asset_id: 'a', category_id: 'c' }
    const buy = (key: string) => record(request('POST', expense, key))
    assert.equal((await record(request('POST', { ...expense, type: 'income' }))).status, 400)
    assert.equal((await record(request('POST', { ...expense, amount: 0 }))).status, 400)
    assert.deepEqual(await snapshot(), [false, 0, 5000])
    const saved = await buy('save-wish')
    assert.equal(saved.status, 201)
    assert.equal((await (await buy('save-wish')).json()).id, (await saved.json()).id)
    assert.equal((await buy('different-request')).status, 400)
    assert.deepEqual(await snapshot(), [true, 1, 3500])
    assert.equal((await DELETE(request('DELETE'), context)).status, 200)
    assert.equal((await buy('deleted-wish')).status, 400)
    assert.deepEqual(await snapshot(), [undefined, 1, 3500])
    console.log('Wishlist validation, completion, rollback and duplicate purchase checks passed')
  } finally {
    db.close()
    await rm(dir, { recursive: true, force: true })
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
