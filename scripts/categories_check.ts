import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NextRequest } from 'next/server'
import { categorySnapshot, categoryValues } from '../lib/category-settings'
import type { Category } from '../lib/types'

async function main() {
  const dir = await mkdtemp(join(tmpdir(), 'lifewallet-categories-'))
  process.env.TURSO_DATABASE_URL = 'file:' + join(dir, 'test.db')
  delete process.env.TURSO_AUTH_TOKEN
  process.env.WORK_MCP_TOKEN = 'local-fixture-only-owner-token-with-32-chars'
  const { default: db, initDb } = await import('../lib/db')
  const { GET, PATCH, POST } = await import('../app/api/categories/route')
  const { PATCH: edit } = await import('../app/api/categories/[id]/route')
  const request = (method: string, body?: unknown, key?: string) => new NextRequest('http://localhost/api/categories', {
    method,
    headers: {
      authorization: 'Bearer ' + process.env.WORK_MCP_TOKEN,
      'content-type': 'application/json',
      ...(key && { 'idempotency-key': key }),
    },
    body: JSON.stringify(body),
  })
  const save = (body: unknown, key?: string) => PATCH(request('PATCH', body, key))
  const list = async (): Promise<Category[]> => (await GET(request('GET'))).json()
  const linked = async () => (await db.execute(
    'SELECT category_id FROM transactions UNION ALL SELECT category_id FROM recurring_transactions'
  )).rows.map(row => row.category_id)
  const auditCount = async () => (await db.execute('SELECT count(*) AS n FROM ledger_audit')).rows[0].n
  const revision = async () => (await db.execute("SELECT revision FROM recurring_transactions WHERE id='r'")).rows[0].revision
  try {
    await initDb()
    await db.executeMultiple(`
      INSERT INTO categories (id,type,name,ord,visible) VALUES
        ('a','expense','A',0,1),('b','expense','B',1,1),('c','expense','C',2,0),('d','income','D',0,1);
      INSERT INTO assets (id,group_type,name) VALUES ('bank','bank','Fixture');
      INSERT INTO transactions (id,type,category_id,date,amount) VALUES ('t','expense','b','2025-01-01',1200);
      INSERT INTO recurring_transactions (id,type,category_id) VALUES ('r','expense','b');
    `)
    const before = await list()
    const expenses = before.filter(c => c.type === 'expense')
    const [a,,c] = expenses.map(cat => ({ id: cat.id, ...categoryValues(cat) }))
    const create = { ...a, id: null, name: 'New', default_asset_id: 'bank', essentiality: 'needs' }
    const update = { ...a, name: 'Changed', budget_excluded: true }
    const body = { type: 'expense', previous: categorySnapshot(expenses), items: [c, create, update], deletedIds: ['b'] }
    for (const invalid of [
      null, [], {}, { ...body, type: 'other' }, { ...body, previous: [] },
      { ...body, deletedIds: [] }, { ...body, deletedIds: ['d'] }, { ...body, deletedIds: ['b', 'b'] },
      { ...body, items: [a, a, c] }, { ...body, items: [a, c, { ...create, type: 'income' }] },
      { ...body, items: [a, c, { ...create, is_system: true }] },
      { ...body, items: [a, c, { ...create, name: '  ' }] },
    ]) assert.equal((await save(invalid)).status, 400)
    assert.equal((await save({ ...body, items: [a, c, { ...create, default_asset_id: 'missing' }] })).status, 404)
    assert.equal(await auditCount(), 0)
    // Even a late failure must undo the delete, unlinking, reordering, insert and all audit entries.
    await db.execute("CREATE TRIGGER stop_edit BEFORE UPDATE ON categories WHEN OLD.id='a' BEGIN SELECT RAISE(ABORT, 'test'); END")
    assert.equal((await save(body, 'list')).status, 500)
    assert.deepEqual(await list(), before)
    assert.deepEqual(await linked(), ['b', 'b'])
    assert.equal(await revision(), 0)
    assert.equal(await auditCount(), 0)
    await db.execute('DROP TRIGGER stop_edit')
    const response = await save(body, 'list')
    assert.equal(response.status, 200)
    const after = await list()
    assert.deepEqual(await response.json(), after)
    assert.deepEqual(await (await save(body, 'list')).json(), after)
    assert.equal(await auditCount(), 4)
    assert.deepEqual(await linked(), ['', ''])
    assert.equal(await revision(), 1)
    assert.deepEqual(after.map(cat => [cat.name, cat.order]), [['C', 0], ['New', 1], ['Changed', 2], ['D', 0]])
    assert.equal(after[0].visible, false)
    assert.equal(after[1].default_asset_id, 'bank')
    assert.equal(after[2].budget_excluded, true)
    assert.deepEqual(after[3], before[3])
    assert.equal((await save(body, 'other-key')).status, 400)
    const stale = {
      type: 'expense', previous: categorySnapshot(after.slice(0, 3)), deletedIds: [],
      items: after.slice(0, 3).map(cat => ({ id: cat.id, ...categoryValues(cat) })),
    }
    const edited = await edit(request('PATCH', { name: 'Concurrent' }), { params: Promise.resolve({ id: 'a' }) })
    assert.equal(edited.status, 200)
    for (const invalid of [undefined, null, [], 'name'])
      assert.equal((await edit(request('PATCH', invalid), { params: Promise.resolve({ id: 'a' }) })).status, 400)
    assert.equal((await save(stale)).status, 400)
    assert.equal((await (await save(body, 'list')).json())[2].name, 'Concurrent')
    assert.equal((await POST(request('POST', { type: 'income', name: 'Other' }))).status, 201)
    assert.equal((await list()).length, 5)
    console.log('Category rollback, retry, order, validation and stale edit checks passed')
  } finally {
    db.close()
    await rm(dir, { recursive: true, force: true })
  }
}

main().catch(err => { console.error(err); process.exitCode = 1 })
