import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NextRequest } from 'next/server'
import { getManagedBalances } from '../lib/finance'
import type { Asset } from '../lib/types'

async function main() {
  const dir = await mkdtemp(join(tmpdir(), 'lifewallet-delete-'))
  // 실제 사용자 데이터에 접근하지 않고 로컬 임시 DB에서 API를 실행한다.
  process.env.TURSO_DATABASE_URL = `file:${join(dir, 'test.db')}`
  delete process.env.TURSO_AUTH_TOKEN
  process.env.WORK_MCP_TOKEN = 'local-fixture-only-owner-token-with-32-chars'
  const authHeaders = {authorization: 'Bearer ' + process.env.WORK_MCP_TOKEN}
  const { default: db, initDb } = await import('../lib/db')
  const { DELETE, PATCH } = await import('../app/api/assets/[id]/route')
  const { GET } = await import('../app/api/assets/route')
  const { POST: apply } = await import('../app/api/recurring/[id]/apply/route')
  const assets = async (): Promise<Asset[]> =>
    (await GET(new NextRequest('http://localhost/api/assets', { headers: authHeaders }))).json()
  const transfer = (month: string, revision: number) => apply(new NextRequest('http://localhost/api/recurring/outgoing/apply', {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeaders },
    body: JSON.stringify({ month, revision }),
  }), { params: Promise.resolve({ id: 'outgoing' }) })
  const remove = (id: string) => DELETE(new NextRequest(`http://localhost/api/assets/${id}`, { method: 'DELETE', headers: authHeaders }), { params: Promise.resolve({ id }) })
  try {
    await initDb()
    for (const id of ['target', 'other', 'rollback']) {
      await db.execute({ sql: "INSERT INTO assets (id,group_type,name,balance) VALUES (?,'bank',?,1000)", args: [id, id] })
    }
    for (const [id, asset, from, to] of [
      ['income', 'target', '', ''],
      ['outgoing', '', 'target', 'other'],
      ['incoming', '', 'other', 'target'],
      ['unrelated', 'other', '', ''],
      ['rollback-tx', 'rollback', '', ''],
    ]) {
      await db.execute({ sql: "INSERT INTO transactions (id,date,type,amount,asset_id,from_asset_id,to_asset_id) VALUES (?,'2026-10-10','transfer',100,?,?,?)", args: [id, asset, from, to] })
      await db.execute({ sql: "INSERT INTO recurring_transactions (id,type,amount,asset_id,from_asset_id,to_asset_id) VALUES (?,'transfer',100,?,?,?)", args: [id, asset, from, to] })
    }
    await db.execute("INSERT INTO categories (id,type,name,default_asset_id) VALUES ('cat','expense','category','target')")
    await db.execute("INSERT INTO savings_goals (id,name,asset_id,current_amount) VALUES ('goal','goal','target',500)")
    const rows = async (table: string) => (await db.execute('SELECT * FROM ' + table + ' ORDER BY rowid')).rows
    const links = async () => ({
      transactions: await rows('transactions'), templates: await rows('recurring_transactions'),
      categories: await rows('categories'), goals: await rows('savings_goals'),
      effects: await rows('ledger_balance_effects'), entries: await rows('recurring_entries'),
      applications: await rows('recurring_applications'),
    })
    await db.execute("UPDATE assets SET balance_date='2025-01-01' WHERE id='other'")
    const beforeHide = await links()
    assert.equal(getManagedBalances(await assets()).managedBalance, 3000)
    const hidden = await PATCH(new NextRequest('http://localhost/api/assets/target', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json', ...authHeaders }, body: JSON.stringify({ visible: false }),
    }), { params: Promise.resolve({ id: 'target' }) })
    assert.equal(hidden.status, 200)
    assert.equal((await hidden.json()).visible, false)
    assert.deepEqual(await links(), beforeHide)
    assert.equal(getManagedBalances(await assets()).managedBalance, 2000)

    // Excluding the source from totals must not disable its recurring transfer.
    // The destination already includes this transfer in its checkpoint.
    const applied = await transfer('2025-01', 0)
    assert.equal(applied.status, 201)
    assert.deepEqual((await applied.json()).transaction.balance_effects, { target: true, other: false })
    assert.equal((await assets()).find(a => a.id === 'target')?.balance, 900)
    const before = await links()

    assert.equal((await remove('target')).status, 200)
    assert.equal((await assets()).some(a => a.id === 'target'), false)
    assert.equal((await (await transfer('2025-02', 0)).json()).error_detail.code, 'CONFLICT')
    assert.equal((await (await transfer('2025-02', 1)).json()).error_detail.code, 'INVALID_TARGET')
    const after = await links()
    assert.deepEqual(after.effects, before.effects.filter(e => e.asset_id !== 'target'))
    assert.deepEqual(after.entries, before.entries)
    assert.deepEqual(after.applications, before.applications)
    const unlink = (row: Record<string, unknown>) => ({ ...row,
      asset_id: row.asset_id === 'target' ? '' : row.asset_id,
      from_asset_id: row.from_asset_id === 'target' ? '' : row.from_asset_id,
      to_asset_id: row.to_asset_id === 'target' ? '' : row.to_asset_id,
    })
    assert.deepEqual(after.transactions, before.transactions.map(unlink))
    assert.deepEqual(after.templates,
      before.templates.map(r => [r.asset_id, r.from_asset_id, r.to_asset_id].includes('target')
        ? { ...unlink(r), enabled: 0, revision: Number(r.revision) + 1 } : r))
    assert.equal((await db.execute("SELECT balance FROM assets WHERE id='other'")).rows[0].balance, 1000)
    assert.equal((await db.execute("SELECT default_asset_id FROM categories WHERE id='cat'")).rows[0].default_asset_id, '')
    const goal = (await db.execute("SELECT asset_id,current_amount FROM savings_goals WHERE id='goal'")).rows[0]
    assert.equal(goal.asset_id, '')
    assert.equal(goal.current_amount, 500)
    const missing = await remove('target')
    assert.equal(missing.status, 404)
    assert.deepEqual((await missing.json()).error_detail.details, { entity: 'assets', id: 'target' })
    assert.equal((await remove('missing')).status, 404)

    await db.execute("UPDATE categories SET default_asset_id='rollback' WHERE id='cat'")
    await db.execute("UPDATE savings_goals SET asset_id='rollback' WHERE id='goal'")
    await db.execute("INSERT INTO ledger_balance_effects VALUES ('rollback-tx','rollback',1)")
    const beforeFailure = await links()
    await db.execute("CREATE TRIGGER reject_delete BEFORE DELETE ON assets WHEN OLD.id='rollback' BEGIN SELECT RAISE(ABORT,'test failure'); END")
    assert.equal((await remove('rollback')).status, 500)
    assert.deepEqual(await links(), beforeFailure)
    assert.equal((await db.execute("SELECT COUNT(*) AS count FROM assets WHERE id='rollback'")).rows[0].count, 1)
    console.log('자산 삭제 검증 통과: 실제 삭제, 집계 제외 구분, 거래 보존, 연결 해제, 반복 거래 중지, 404, 원자적 롤백')
  } finally {
    db.close()
    await rm(dir, { recursive: true, force: true })
  }
}
main().catch(err => { console.error(err); process.exitCode = 1 })
