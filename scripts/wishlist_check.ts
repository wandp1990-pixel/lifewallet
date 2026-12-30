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
  const { PATCH: editTransaction, DELETE: eraseTransaction } = await import('../app/api/transactions/[id]/route')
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
  const snapshot = async () => {
    const [item] = await list()
    return [
      item?.is_done, item?.revision,
      (await db.execute('SELECT id FROM transactions')).rows.length,
      (await db.execute("SELECT balance FROM assets WHERE id='a'")).rows[0].balance,
    ]
  }
  const conflict = async (response: Response) => {
    assert.equal(response.status, 400)
    assert.equal((await response.json()).error_detail.code, 'CONFLICT')
  }
  try {
    // The pre-migration schema has no revision. Existing items should start at zero.
    await db.executeMultiple(`
      CREATE TABLE wishlist (
        id TEXT PRIMARY KEY, type TEXT, name TEXT, price INTEGER, priority INTEGER,
        target_date TEXT, is_done INTEGER, memo TEXT, created_at TEXT
      );
      INSERT INTO wishlist VALUES ('old','wish','Old',100,1,'',0,'','2024-01-01');
    `)
    await initDb()
    assert.equal((await list())[0].revision, 0)
    assert.equal((await DELETE(request('DELETE'), { params: Promise.resolve({ id: 'old' }) })).status, 200)
    await db.execute("INSERT INTO assets (id,group_type,name,balance) VALUES ('a','bank','a',5000)")
    await db.execute("INSERT INTO categories (id,type,name) VALUES ('c','expense','c')")
    const create = () => POST(request('POST', { name: '  wish ', price: 2000 }, 'create-wish'))
    const item = await (await create()).json()
    assert.equal(item.name, 'wish')
    assert.equal((await (await create()).json()).id, item.id)
    const context = { params: Promise.resolve({ id: item.id }) }
    const patch = (body: object, key?: string) => PATCH(request('PATCH', body, key), context)
    const remove = (revision?: number, key?: string) =>
      DELETE(request('DELETE', revision === undefined ? undefined : { revision }, key), context)
    for (const bad of [
      { price: -1 }, { name: ' ' }, { priority: 4 }, { type: 'other' },
      { price: 1.5 }, { target_date: '2025-02-29' }, { is_done: 'false' },
    ]) {
      assert.equal((await patch(bad)).status, 400)
      assert.equal((await POST(request('POST', { name: 'x', ...bad }))).status, 400)
    }
    assert.deepEqual(await list(), [item])
    assert.equal(item.revision, 0)
    for (const revision of [-1, 1.5, '0', null, true]) {
      assert.equal((await patch({ revision, name: 'invalid' })).status, 400)
    }
    const complete = () => patch({ is_done: true }, 'complete')
    assert.equal((await complete()).status, 200)
    assert.deepEqual(await snapshot(), [true, 1, 0, 5000])
    await conflict(await patch({ is_done: false }))
    await conflict(await remove())
    assert.equal((await patch({ is_done: false, revision: 1 })).status, 200)
    const edit = () => patch({ price: 2100, revision: 2 }, 'edit')
    const updated = await (await edit()).json()
    assert.deepEqual(updated, { ...item, revision: 3, price: 2100 })
    assert.deepEqual(await (await create()).json(), updated)
    assert.deepEqual(await (await complete()).json(), updated)
    await conflict(await patch({ name: 'stale', price: 2000, revision: 2 }))
    await conflict(await remove(2))
    assert.deepEqual(await list(), [updated])

    // Two open forms capture the same revision. Only one can post the expense.
    const expense = { wishlist_id: item.id, date: '2025-01-02', type: 'expense', amount: 1500, asset_id: 'a', category_id: 'c' }
    const buy = (key: string, wishlist_revision?: number) => record(request('POST', { ...expense, wishlist_revision }, key))
    for (const invalid of [{ type: 'income' }, { amount: 0 }, { wishlist_revision: '3' }]) {
      assert.equal((await record(request('POST', { ...expense, wishlist_revision: 3, ...invalid }))).status, 400)
    }
    assert.deepEqual(await snapshot(), [false, 3, 0, 5000])
    // Failing the last write must undo the purchase, including the account debit.
    await db.execute(`CREATE TRIGGER fail_receipt BEFORE INSERT ON ledger_requests
      WHEN NEW.request_id='save-wish' BEGIN SELECT RAISE(ABORT, 'fixture failure'); END`)
    assert.equal((await buy('save-wish', 3)).status, 500)
    assert.deepEqual(await snapshot(), [false, 3, 0, 5000])
    await db.execute('DROP TRIGGER fail_receipt')
    const [saved, retried] = await Promise.all([buy('save-wish', 3), buy('save-wish', 3)])
    assert.deepEqual([saved.status, retried.status], [201, 201])
    const purchase = await saved.json()
    assert.deepEqual(await retried.json(), purchase)
    await conflict(await buy('different-request', 3))
    assert.deepEqual(await snapshot(), [true, 4, 1, 3500])

    // Undo changes the wishlist only. A previously open form cannot claim the item again.
    const undo = () => patch({ is_done: false, revision: 4 }, 'undo')
    const reopened = await (await undo()).json()
    assert.deepEqual(reopened, { ...updated, revision: 5 })
    await conflict(await buy('stale-form', 3))
    await conflict(await buy('legacy-form'))
    assert.deepEqual(await (await edit()).json(), reopened)
    assert.equal((await (await buy('save-wish', 3)).json()).id, purchase.id)
    assert.deepEqual(await snapshot(), [false, 5, 1, 3500])
    assert.equal((await db.execute('SELECT id FROM transactions')).rows[0].id, purchase.id)

    const keys = ['fresh-form', 'other-tab']
    const competing = await Promise.all(keys.map(key => buy(key, reopened.revision)))
    assert.deepEqual(competing.map(r => r.status).sort(), [201, 400])
    const winner = competing.findIndex(r => r.ok)
    await conflict(competing[1 - winner])
    const latest = await competing[winner].json()
    const replay = () => buy(keys[winner], reopened.revision)
    assert.notEqual(latest.id, purchase.id)
    assert.equal((await (await undo()).json()).is_done, true)
    assert.deepEqual(await snapshot(), [true, 6, 2, 2000])

    // Later expense edits and deletions survive even if the purchase receipt is retried.
    const txContext = { params: Promise.resolve({ id: latest.id }) }
    const edited = await editTransaction(request('PATCH', {
      previous: latest, amount: 1300, content: 'edited purchase',
    }, 'edit-purchase'), txContext)
    assert.equal(edited.status, 200)
    const revised = await edited.json()
    assert.equal(revised.amount, 1300)
    await conflict(await replay())
    assert.deepEqual(await snapshot(), [true, 6, 2, 2200])
    const erasePurchase = () => eraseTransaction(request('DELETE', {
      previous: revised,
      expected_assets: [{ id: 'a', name: 'a', group_type: 'bank', balance: 2200, balance_date: '' }],
    }, 'erase-purchase'), txContext)
    assert.equal((await erasePurchase()).status, 200)
    await conflict(await replay())
    assert.deepEqual(await snapshot(), [true, 6, 1, 3500])
    assert.equal((await db.execute('SELECT id FROM transactions')).rows[0].id, purchase.id)
    await conflict(await buy('still-complete', 6))
    assert.equal((await patch({ is_done: false, revision: 6 })).status, 200)
    assert.deepEqual(await snapshot(), [false, 7, 1, 3500])
    await conflict(await buy('stale-after-delete', 5))
    const rebuy = () => buy('buy-again', 7)
    const replacement = await rebuy()
    assert.equal(replacement.status, 201)
    const replacementId = (await replacement.json()).id
    assert.notEqual(replacementId, latest.id)
    await conflict(await replay())
    assert.equal((await (await rebuy()).json()).id, replacementId)
    assert.equal((await (await erasePurchase()).json()).duplicate, true)
    assert.deepEqual(await snapshot(), [true, 8, 2, 2000])
    assert.equal((await remove(8, 'delete')).status, 200)
    assert.equal((await remove(8, 'delete')).status, 200)
    assert.equal((await create()).status, 404)
    assert.equal((await edit()).status, 404)
    await conflict(await buy('deleted-wish', 8))
    assert.deepEqual(await snapshot(), [undefined, undefined, 2, 2000])

    // A legacy purchase without a revision still works on a never-changed item.
    const legacy = await (await POST(request('POST', { name: 'legacy' }))).json()
    const legacyPurchase = () => record(request('POST', { ...expense, wishlist_id: legacy.id }, 'legacy'))
    assert.equal((await legacyPurchase()).status, 201)
    assert.equal((await legacyPurchase()).status, 201)
    assert.deepEqual(await snapshot(), [true, 1, 3, 500])
    console.log('Wishlist migration, conflict, retry, rollback and purchase reopening checks passed')
  } finally {
    db.close()
    await rm(dir, { recursive: true, force: true })
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
