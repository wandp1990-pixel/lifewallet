import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NextRequest } from 'next/server'
import { savingsDayLabel, savingsProgress } from '../lib/savings'

async function main() {
  assert.equal(savingsProgress(999, 1000), 99)
  assert.equal(savingsProgress(1100, 1000), 100)
  assert.equal(savingsProgress(10, 0), 0)
  assert.equal(savingsDayLabel('2024-03-01', new Date('2024-02-29T14:59Z')), 'D-1')
  assert.equal(savingsDayLabel('2024-03-01', new Date('2024-02-29T15:00Z')), 'D-Day')
  assert.equal(savingsDayLabel('2024-03-01', new Date('2024-03-01T15:00Z')), '1일 지남')

  const dir = await mkdtemp(join(tmpdir(), 'lifewallet-savings-'))
  process.env.TURSO_DATABASE_URL = `file:${join(dir, 'test.db')}`
  delete process.env.TURSO_AUTH_TOKEN
  process.env.WORK_MCP_TOKEN = 'local-fixture-only-owner-token-with-32-chars'
  const { default: db } = await import('../lib/db')
  const { GET, POST } = await import('../app/api/savings/route')
  const { PATCH, DELETE } = await import('../app/api/savings/[id]/route')
  const { PATCH: editAsset, DELETE: deleteAsset } = await import('../app/api/assets/[id]/route')
  const request = (method: string, body?: unknown, key?: string, path = 'savings') => new NextRequest('http://localhost/api/' + path, {
    method,
    headers: {
      authorization: 'Bearer ' + process.env.WORK_MCP_TOKEN, 'Content-Type': 'application/json',
      ...(key && { 'Idempotency-Key': key }),
    },
    body: JSON.stringify(body),
  })
  const list = async () => (await GET(request('GET'))).json()
  try {
    assert.deepEqual(await list(), [])
    await db.execute("INSERT INTO assets (id,group_type,name,balance) VALUES ('s','savings','s',3500)")
    const input = { name: '  test  ', target_amount: 1000, current_amount: 999, target_date: '2028-02-29', asset_id: 's' }
    const createRequest = () => request('POST', input, 'test-goal-retry')
    const create = await POST(createRequest())
    assert.equal(create.status, 201)
    const goal = await create.json()
    assert.deepEqual(await (await POST(createRequest())).json(), goal)
    assert.equal(goal.name, 'test')
    assert.equal(goal.current_amount, 999)
    const context = { params: Promise.resolve({ id: goal.id }) }
    const patch = (fields: object, key?: string) => PATCH(request('PATCH', fields, key), context)
    const remove = (body?: unknown, key?: string) => DELETE(request('DELETE', body, key), context)
    for (const invalid of [
      { name: '  ' }, { target_amount: 0 }, { target_amount: '10' }, { target_amount: null },
      { current_amount: -1 }, { current_amount: 1.5 }, { target_date: '2027-02-29' },
      { asset_id: 'missing' }, { memo: [] },
    ]) {
      assert.equal((await POST(request('POST', { ...input, ...invalid }))).status, 400)
      assert.equal((await patch(invalid)).status, 400)
    }
    assert.equal((await POST(request('POST', { name: 'no amount' }))).status, 400)
    assert.deepEqual(await list(), [goal])

    // The manually entered amount belongs to the goal throughout account changes.
    const target = { target_amount: 900, target_date: '2029-12-31' }
    const revised = { ...goal, ...target }
    assert.deepEqual(await (await patch({ previous: goal, ...target })).json(), revised)
    await db.execute("INSERT INTO assets (id,group_type,name,balance) VALUES ('other','savings','other',5000)")
    const move = () => patch({ previous: revised, asset_id: 'other' }, 'move-goal')
    const linked = { ...revised, asset_id: 'other' }
    assert.deepEqual(await (await move()).json(), linked)
    const account = { params: Promise.resolve({ id: 'other' }) }
    const assetRequest = (method: string, fields: object) => request(method, fields, undefined, 'assets/other')
    const renamed = await (await editAsset(assetRequest('PATCH', { name: 'renamed', balance: 8000 }), account)).json()
    assert.equal(renamed.name, 'renamed')
    assert.equal(renamed.balance, 8000)
    assert.deepEqual(await list(), [linked])
    const hidden = await (await editAsset(assetRequest('PATCH', { previous: renamed, visible: false }), account)).json()
    assert.equal(hidden.visible, false)
    assert.deepEqual(await list(), [linked])

    assert.equal((await deleteAsset(assetRequest('DELETE', { previous: hidden }), account)).status, 200)
    const detached = { ...linked, asset_id: '' }
    assert.deepEqual(await list(), [detached])
    const stale = await patch({ previous: linked, asset_id: 'other', current_amount: 8000 })
    assert.equal((await stale.json()).error_detail.code, 'CONFLICT')
    const missing = await patch({ previous: detached, asset_id: 'other' })
    assert.equal((await missing.json()).error_detail.code, 'INVALID_TARGET')
    assert.deepEqual(await (await move()).json(), detached)
    assert.deepEqual(await list(), [detached])

    const changes = { target_amount: goal.target_amount, current_amount: 1100, asset_id: '', target_date: '' }
    assert.deepEqual(await (await patch(changes)).json(), { ...goal, ...changes })
    const latest = { ...goal, ...changes }
    assert.deepEqual(await list(), [latest])
    for (const res of [
      await patch({ previous: goal, current_amount: goal.current_amount, name: 'stale' }),
      await remove({ previous: goal }),
      await remove({ previous: null }),
    ]) {
      assert.equal(res.status, 400)
      assert.equal((await res.json()).error_detail.code, 'CONFLICT')
    }
    assert.equal((await remove({ id: goal.id })).status, 400)
    assert.deepEqual(await list(), [latest])

    const edit = { previous: latest, name: 'updated', memo: 'private memo' }
    const update = () => patch(edit, 'edit-goal')
    const edited = await (await update()).json()
    assert.deepEqual(edited, { ...latest, name: edit.name, memo: edit.memo })
    assert.equal((await patch({ ...edit, name: 'different' }, 'edit-goal')).status, 400)
    const final = { ...edited, current_amount: 1300 }
    assert.deepEqual(await (await patch({ previous: edited, current_amount: 1300 })).json(), final)
    // Lost responses must not reapply old fields or return a stale balance.
    assert.deepEqual(await (await POST(createRequest())).json(), final)
    assert.deepEqual(await (await update()).json(), final)
    assert.deepEqual(await list(), [final])
    assert.equal((await remove({ previous: edited })).status, 400)
    const del = () => remove({ previous: final }, 'delete-goal')
    assert.equal((await del()).status, 200)
    assert.equal((await del()).status, 200)
    assert.equal((await remove()).status, 404)
    assert.equal((await patch({ memo: 'gone' })).status, 404)
    assert.equal((await POST(createRequest())).status, 404)
    assert.equal((await update()).status, 404)
    assert.deepEqual(await list(), [])
    const legacy = await (await POST(request('POST', input))).json()
    assert.equal((await DELETE(request('DELETE'), { params: Promise.resolve({ id: legacy.id }) })).status, 200)
    assert.equal((await db.execute('SELECT balance FROM assets')).rows[0].balance, 3500)
    const receipts = (await db.execute('SELECT response_json FROM ledger_requests')).rows
    assert.doesNotMatch(JSON.stringify(receipts), /private memo/)
    console.log('Savings goal validation, asset links, stale edit/delete, compatibility and retry checks passed')
  } finally {
    db.close()
    await rm(dir, { recursive: true, force: true })
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
