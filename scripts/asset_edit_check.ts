import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NextRequest } from 'next/server'

async function main() {
  const dir = await mkdtemp(join(tmpdir(), 'lifewallet-asset-edit-'))
  process.env.TURSO_DATABASE_URL = 'file:' + join(dir, 'test.db')
  delete process.env.TURSO_AUTH_TOKEN
  process.env.WORK_MCP_TOKEN = 'local-fixture-only-owner-token-with-32-chars'
  const { default: db, initDb } = await import('../lib/db')
  const { GET, POST } = await import('../app/api/assets/route')
  const { PATCH, DELETE } = await import('../app/api/assets/[id]/route')
  const { POST: addTransaction } = await import('../app/api/transactions/route')
  const request = (method: string, body?: unknown, key?: string) => new NextRequest('http://localhost/api/assets', {
    method,
    headers: {
      authorization: 'Bearer ' + process.env.WORK_MCP_TOKEN,
      'content-type': 'application/json',
      ...(key && { 'idempotency-key': key }),
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
  const context = (id: string) => ({ params: Promise.resolve({ id }) })
  const snapshot = async () => Promise.all(['assets', 'transactions', 'ledger_balance_effects', 'ledger_audit', 'ledger_requests']
    .map(async table => (await db.execute('SELECT * FROM ' + table + ' ORDER BY rowid')).rows))

  try {
    await initDb()
    await db.execute("INSERT INTO categories (id,type,name) VALUES ('food','expense','Food')")
    const base = { name: 'Bank', group_type: 'bank', balance_date: '2025-01-01', balance: 1000 }
    const create = () => POST(request('POST', base, 'create'))
    const response = await create()
    assert.equal(response.status, 201)
    const original = await response.json()
    const ctx = context(original.id)
    const read = async () => (await (await GET(request('GET'))).json())[0]
    assert.deepEqual(await read(), original)
    const expense = () => addTransaction(request('POST', {
      type: 'expense', date: '2025-01-02', asset_id: original.id, category_id: 'food', amount: 100,
    }))
    assert.equal((await expense()).status, 201)
    const latest = await read()
    assert.equal(latest.balance, 900)
    assert.deepEqual(await (await create()).json(), latest)
    const before = await snapshot()
    for (const response of [
      await PATCH(request('PATCH', { previous: original, balance: 1200, balance_date: base.balance_date }), ctx),
      await PATCH(request('PATCH', { previous: original, visible: false }), ctx),
      await DELETE(request('DELETE', { previous: original }), ctx),
    ]) {
      assert.equal(response.status, 400)
      assert.equal((await response.json()).error_detail.code, 'CONFLICT')
    }
    for (const invalid of [null, [], '{', { ...base, balance: null }, { ...base, balance_date: false }])
      assert.equal((await POST(request('POST', invalid))).status, 400)
    for (const invalid of [null, [], '{', {}, { previous: latest }, { balance: null }, { balance_date: '' },
      { balance_date: null }, { balance: 1.25 }, { name: 'Invalid', balance_date: '2025-02-29' }])
      assert.equal((await PATCH(request('PATCH', invalid), ctx)).status, 400)
    for (const invalid of [null, [], '{', { previous: null }, { name: 'Bank' }])
      assert.equal((await DELETE(request('DELETE', invalid), ctx)).status, 400)
    assert.deepEqual(await snapshot(), before)

    const save = () => PATCH(request('PATCH', {
      previous: latest, name: 'Updated', balance: -300, balance_date: base.balance_date,
    }, 'save'), ctx)
    const updated = await (await save()).json()
    assert.equal(updated.name, 'Updated')
    assert.equal(updated.balance, -300)
    assert.deepEqual(await (await save()).json(), updated)
    assert.equal((await expense()).status, 201)
    const after = await read()
    assert.equal(after.balance, -400)
    assert.deepEqual(await (await save()).json(), after)
    assert.equal((await db.execute("SELECT COUNT(*) AS n FROM ledger_audit WHERE request_id='save' AND action='set_balance'")).rows[0].n, 1)
    const renamed = await (await PATCH(request('PATCH', { previous: after, name: 'New' }), ctx)).json()
    assert.equal(renamed.balance, after.balance)
    assert.equal((await PATCH(request('PATCH', { previous: after, balance_date: '2025-01-02' }), ctx)).status, 400)
    assert.equal((await DELETE(request('DELETE', { previous: after }), ctx)).status, 400)
    const remove = () => DELETE(request('DELETE', { previous: renamed }, 'remove'), ctx)
    assert.equal((await remove()).status, 200)
    assert.equal((await remove()).status, 200)
    assert.equal((await save()).status, 404)
    assert.equal((await create()).status, 404)
    assert.equal(await read(), undefined)

    // 부채의 -0은 브라우저에서 0으로 직렬화되며, 입력은 양의 원금이다.
    const loan = await (await POST(request('POST', { ...base, group_type: 'loan', balance: 0 }))).json()
    const loanChange = await PATCH(request('PATCH', {
      previous: loan, balance: 3000, balance_date: base.balance_date, interest_rate: 3.25,
    }), context(loan.id))
    assert.equal(loanChange.status, 200)
    assert.equal((await loanChange.json()).balance, -3000)
    assert.equal((await PATCH(request('PATCH', { visible: false }), context(loan.id))).status, 200)
    assert.equal((await DELETE(request('DELETE'), context(loan.id))).status, 200)
    console.log('Asset conflicts, failed-write rollback, retries, signed balances and legacy calls passed')
  } finally {
    db.close()
    await rm(dir, { recursive: true, force: true })
  }
}

main().catch(error => { console.error(error); process.exitCode = 1 })
