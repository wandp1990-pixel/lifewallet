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
  const { POST: apply } = await import('../app/api/recurring/[id]/apply/route')
  const { POST: record } = await import('../app/api/transactions/route')
  const { DELETE: deleteTransaction } = await import('../app/api/transactions/[id]/route')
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
    await db.execute('PRAGMA journal_mode=WAL')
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
    assert.equal(original.revision, 0)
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
    for (const invalid of [null, [], {}, { revision: 0 }, { last_applied_month: '2025-13' }])
      assert.equal((await patch(invalid)).status, 400)
    assert.equal((await POST(request('POST', { ...expense, revision: 1 }))).status, 400)
    assert.equal((await DELETE(request('DELETE', { amount: 0 }), context)).status, 400)
    assert.deepEqual(await list(), [original])
    // A revision-less edit works on a never-edited template. Replaying it must not bump the version.
    const edited = await patch({ amount: 200 }, 'edit')
    assert.equal(edited.status, 200)
    assert.equal((await edited.json()).revision, 1)
    const latest = await (await patch({ amount: 300, last_applied_month: '2025-01', revision: 1 })).json()
    assert.deepEqual(latest, { ...original, amount: 300, last_applied_month: '2025-01', revision: 2 })
    assert.deepEqual(await (await create()).json(), latest)
    assert.deepEqual(await (await patch({ amount: 200 }, 'edit')).json(), latest)
    await db.execute("UPDATE recurring_transactions SET category_id='',asset_id=''")
    const disabled = await (await patch({ enabled: false, revision: 2 })).json()
    assert.equal(disabled.enabled, false)
    assert.equal(disabled.revision, 3)
    assert.equal((await patch({ enabled: true, revision: 3 })).status, 400)
    const remove = () => DELETE(request('DELETE', { revision: 3 }, 'delete'), context)
    assert.equal((await remove()).status, 200)
    assert.equal((await remove()).status, 200)
    assert.equal((await create()).status, 404)
    assert.equal((await patch({ amount: 200 }, 'edit')).status, 404)
    assert.deepEqual(await list(), [])
    const receipts = await db.execute('SELECT response_json FROM ledger_requests')
    for (const row of receipts.rows) assert.doesNotMatch(String(row.response_json), /fixture note/)
    assert.equal((await db.execute('SELECT balance FROM assets')).rows[0].balance, 1000)
    assert.equal((await db.execute('SELECT id FROM transactions')).rows.length, 0)
    // Two clients opened the same template before the first changed its amount and account.
    await db.execute("INSERT INTO assets (id,group_type,name,balance) VALUES ('bank','bank','Bank',2000)")
    const old = { ...expense, note: '' }
    const current = { ...old, amount: 225, asset_id: 'bank' }
    const fresh = await (await POST(request('POST', old, 'recreate'))).json()
    assert.notEqual(fresh.id, original.id)
    assert.equal(fresh.revision, 0)
    const target = { params: Promise.resolve({ id: fresh.id }) }
    const change = (fields: object, key?: string) => PATCH(request('PATCH', fields, key), target)
    const erase = (revision?: unknown, key?: string) =>
      DELETE(request('DELETE', revision === undefined ? undefined : { revision }, key), target)
    const home = (revision: unknown, key?: string) =>
      apply(request('POST', { month: '2024-01', month_start_day: 25, revision }, key), target)
    const manual = (revision: unknown, fields: object, key?: string) => record(request('POST', {
      ...fields, date: '2024-03-01', month_start_day: 25, recurring_id: fresh.id, recurring_revision: revision,
    }, key))
    const expectError = async (res: Response, code: string) => {
      assert.equal(res.status, 400)
      assert.equal((await res.json()).error_detail.code, code)
    }
    async function check(revision: number, months: string[], amounts: number[]) {
      const [item] = await list()
      assert.equal(item.revision, revision)
      assert.equal(item.enabled, true)
      assert.equal(item.amount, current.amount)
      assert.equal(item.asset_id, current.asset_id)
      assert.deepEqual((item.applied_months ?? []).sort(), months)
      assert.equal(item.last_applied_month, months.at(-1) ?? '')
      const entries = await db.execute('SELECT asset_id, amount FROM transactions ORDER BY date')
      assert.deepEqual(entries.rows.map(r => [r.asset_id, r.amount]), amounts.map(amount => ['bank', amount]))
      const balances = await db.execute('SELECT balance FROM assets ORDER BY id')
      assert.deepEqual(balances.rows.map(r => r.balance), [2000 - amounts.reduce((sum, n) => sum + n, 0), 1000])
    }

    assert.equal((await change({ ...current, revision: 0 })).status, 200)
    for (const revision of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1, '1', null, true]) {
      await expectError(await change({ revision, amount: 500 }), 'INVALID_INPUT')
      await expectError(await erase(revision), 'INVALID_INPUT')
      await expectError(await home(revision), 'INVALID_INPUT')
      await expectError(await manual(revision, old), 'INVALID_INPUT')
    }
    for (const revision of [undefined, 0]) {
      await expectError(await change({ ...old, revision }), 'CONFLICT')
      await expectError(await change({ enabled: false, revision }), 'CONFLICT')
      await expectError(await erase(revision), 'CONFLICT')
      await expectError(await home(revision), 'CONFLICT')
      await expectError(await manual(revision, old), 'CONFLICT')
    }
    await check(1, [], [])

    const first = await home(1, 'home')
    assert.equal(first.status, 201)
    const { transaction } = await first.json()
    await check(1, ['2024-01'], [225])
    // A current form can customize the amount without changing the template.
    const submit = () => manual(1, { ...current, amount: 250 }, 'manual')
    const entry = await submit()
    assert.equal(entry.status, 201)
    const saved = await entry.json()
    await check(1, ['2024-01', '2024-02'], [225, 250])

    const disable = () => change({ enabled: false, revision: 1 }, 'disable')
    assert.equal((await (await disable()).json()).revision, 2)
    assert.equal((await change({ enabled: true, revision: 2 })).status, 200)
    await expectError(await change({ enabled: false, revision: 1 }), 'CONFLICT')
    assert.equal((await (await disable()).json()).enabled, true)
    assert.equal((await (await home(1, 'home')).json()).transaction.id, transaction.id)
    assert.equal((await (await submit()).json()).id, saved.id)
    await check(3, ['2024-01', '2024-02'], [225, 250])

    for (const { id } of [transaction, saved]) {
      const deleted = await deleteTransaction(request('DELETE'), { params: Promise.resolve({ id }) })
      assert.equal(deleted.status, 200)
    }
    await check(3, [], [])
    await expectError(await home(1), 'CONFLICT')
    await expectError(await manual(1, old), 'CONFLICT')
    assert.equal((await home(3)).status, 201)
    assert.equal((await manual(3, current)).status, 201)
    await check(3, ['2024-01', '2024-02'], [225, 225])
    await expectError(await erase(1), 'CONFLICT')
    await check(3, ['2024-01', '2024-02'], [225, 225])
    assert.equal((await erase(3, 'delete-latest')).status, 200)
    assert.equal((await erase(3, 'delete-latest')).status, 200)
    assert.deepEqual(await list(), [])

    // Two different writes with the same starting version cannot both commit.
    const race = await (await POST(request('POST', old, 'race-create'))).json()
    const raceContext = { params: Promise.resolve({ id: race.id }) }
    const edits = await Promise.all([400, 500].map(amount =>
      PATCH(request('PATCH', { revision: 0, amount }), raceContext)))
    assert.deepEqual(edits.map(r => r.status).sort(), [200, 400])
    await expectError(edits.find(r => r.status === 400)!, 'CONFLICT')
    assert.equal((await list())[0].revision, 1)
    assert.equal((await list())[0].amount, (await edits.find(r => r.ok)!.json()).amount)
    console.log('Recurring template validation, conflicts, retries, reapplication, rollback and detached template checks passed')
  } finally {
    db.close()
    await rm(dir, { recursive: true, force: true })
  }
}

main().catch(error => { console.error(error); process.exitCode = 1 })
