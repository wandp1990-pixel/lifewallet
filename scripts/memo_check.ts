import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NextRequest } from 'next/server'

async function main() {
  const dir = await mkdtemp(join(tmpdir(), 'lifewallet-memos-'))
  process.env.TURSO_DATABASE_URL = `file:${join(dir, 'test.db')}`
  delete process.env.TURSO_AUTH_TOKEN
  process.env.WORK_MCP_TOKEN = 'local-fixture-only-owner-token-with-32-chars'
  const { default: db } = await import('../lib/db')
  const { GET, POST } = await import('../app/api/memos/route')
  const { PATCH, DELETE } = await import('../app/api/memos/[id]/route')
  const request = (method: string, body?: unknown, key?: string) => new NextRequest('http://localhost/api/memos', {
    method,
    headers: {
      authorization: 'Bearer ' + process.env.WORK_MCP_TOKEN,
      'Content-Type': 'application/json',
      ...(key && { 'Idempotency-Key': key }),
    },
    body: JSON.stringify(body),
  })
  const list = async () => (await GET(request('GET'))).json()
  try {
    assert.deepEqual(await list(), [])
    const input = { title: '  memo fixture  ', content: 'private body', date: '2028-02-29', color: '#FFF9C4' }
    const create = (key = 'memo-create') => POST(request('POST', input, key))
    const first = await create()
    assert.equal(first.status, 201)
    const memo = await first.json()
    assert.equal(memo.title, 'memo fixture')
    assert.equal(memo.pinned, false)
    assert.deepEqual(await (await create()).json(), memo)
    assert.equal((await POST(request('POST', { title: 'conflict' }, 'memo-create'))).status, 400)
    assert.deepEqual(await list(), [memo])

    const context = { params: Promise.resolve({ id: memo.id }) }
    const patch = (fields: unknown, key?: string) => PATCH(request('PATCH', fields, key), context)
    for (const invalid of [null, [], {}, { title: '  ', content: '\n' }, { title: 3 }, { content: {} },
      { date: '2027-02-29' }, { pinned: 'false' }, { color: 'url(example)' }]) {
      assert.equal((await POST(request('POST', invalid))).status, 400)
      assert.equal((await patch(invalid)).status, 400)
    }
    assert.deepEqual(await list(), [memo])

    const second = await (await create('separate-intent')).json()
    assert.notEqual(second.id, memo.id)
    const pinned = await (await patch({ pinned: true }, 'pin')).json()
    assert.deepEqual(pinned, { ...memo, pinned: true })
    assert.deepEqual(await list(), [pinned, second])
    const changed = { ...memo, date: '', title: '', color: '' }
    assert.deepEqual(await (await patch({ date: '', title: '', color: '', pinned: false })).json(), changed)
    assert.equal((await patch({ content: '  ' })).status, 400)
    // A delayed retry must not undo a later edit.
    assert.deepEqual(await (await patch({ pinned: true }, 'pin')).json(), changed)
    assert.deepEqual(await list(), [second, changed])

    // Two editors saw the same memo. Only the first may save or delete that version.
    const edit = () => patch({ previous: changed, title: 'first edit' }, 'guarded-edit')
    const updated = await (await edit()).json()
    assert.deepEqual(updated, { ...changed, title: 'first edit' })
    const stale = await patch({ previous: changed, title: 'late edit' })
    assert.equal(stale.status, 400)
    assert.equal((await stale.json()).error_detail.code, 'CONFLICT')
    const staleDelete = await DELETE(request('DELETE', { previous: changed }), context)
    assert.equal(staleDelete.status, 400)
    assert.equal((await staleDelete.json()).error_detail.code, 'CONFLICT')
    assert.deepEqual(await list(), [second, updated])
    const revised = await (await patch({ previous: updated, content: 'private body v2' })).json()
    assert.deepEqual(revised, { ...updated, content: 'private body v2' })
    assert.deepEqual(await (await edit()).json(), revised)
    assert.equal((await DELETE(request('DELETE', { previous: null }), context)).status, 400)
    const remove = () => DELETE(request('DELETE', { previous: revised }, 'memo-delete'), context)
    assert.equal((await remove()).status, 200)
    assert.equal((await remove()).status, 200)
    assert.equal((await create()).status, 404)
    assert.equal((await patch({ pinned: true })).status, 404)
    assert.equal((await DELETE(request('DELETE'), context)).status, 404)
    assert.deepEqual(await list(), [second])
    // Compatibility with existing clients that delete without a body.
    assert.equal((await DELETE(request('DELETE'), { params: Promise.resolve({ id: second.id }) })).status, 200)
    assert.deepEqual(await list(), [])
    const receipts = await db.execute('SELECT response_json FROM ledger_requests')
    for (const { response_json } of receipts.rows) {
      assert.doesNotMatch(String(response_json), /private body|memo fixture/)
    }
    console.log('Memo snapshot conflicts, retries, privacy and legacy calls passed')
  } finally {
    db.close()
    await rm(dir, { recursive: true, force: true })
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
