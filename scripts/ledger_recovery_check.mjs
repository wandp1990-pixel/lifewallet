// Synthetic rehearsal only. No external DB paths, accounts or credentials.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { backup, DatabaseSync } from 'node:sqlite'
import { fileURLToPath, pathToFileURL } from 'node:url'

const require = createRequire(import.meta.url)
const cli = fileURLToPath(new URL('restore_ledger_transaction.ts', import.meta.url))
const dir = mkdtempSync(join(tmpdir(), 'lifewallet-recovery-'))
const source = join(dir, 'source.db')
const snapshot = join(dir, 'snapshot.db')
const recovery = join(dir, 'recovery.db')

async function seed() {
  process.env.TURSO_DATABASE_URL = pathToFileURL(source).href
  delete process.env.TURSO_AUTH_TOKEN
  const { default: db, initDb } = require('../lib/db.ts')
  const { workAuthSchema } = require('../lib/work-auth-schema.ts')
  const { deleteTransaction, ledgerWrite, saveTransaction, selectTransaction } = require('../lib/ledger-service.ts')
  const { saveRecurringEntry } = require('../app/api/recurring/application.ts')
  try {
    await initDb()
    await db.executeMultiple(workAuthSchema)
    await db.executeMultiple(`
      INSERT INTO work_auth_user (id,name,email,emailVerified,createdAt,updatedAt)
        VALUES ('fixture','fixture','fixture@example.invalid',0,1,1);
      INSERT INTO assets (id,group_type,name,balance,balance_date) VALUES
        ('bank','bank','bank',200000,'2024-01-01'), ('goal','savings','goal',50000,'2024-01-01'),
        ('loan','loan','loan',-30000,'2024-01-01');
      INSERT INTO categories (id,type,name,default_asset_id) VALUES ('cat','expense','cat','bank');
      INSERT INTO budgets VALUES (2024,1,'cat',7000);
      INSERT INTO savings_goals (id,name,target_amount,asset_id) VALUES ('save','save',80000,'goal');
      INSERT INTO wishlist (id,name,revision) VALUES ('wish','wish',3);
      INSERT INTO memos (id,title,content,pinned) VALUES ('note','note','fixture memo',1);
      INSERT INTO ai_reports (id,year,month,content) VALUES ('report',2024,1,'fixture');
      INSERT INTO work_receipt_requests VALUES ('legacy','fixture','{}');
      INSERT INTO recurring_transactions (id,type,amount,category_id,asset_id)
        VALUES ('plan','expense',2000,'cat','bank');
    `)
    const move = {
      type: 'transfer', date: '2024-01-01', amount: 10000, fee: 300,
      from_asset_id: 'bank', to_asset_id: 'goal',
      balance_excluded_asset_ids: ['bank'], balance_included_asset_ids: ['goal'],
    }
    const payment = {
      type: 'loan_repayment', date: '2024-01-02', amount: 5000, fee: 500,
      from_asset_id: 'bank', to_asset_id: 'loan',
    }
    const save = (key, data) => ledgerWrite('record_transaction', key, data,
      tx => saveTransaction(tx, key, data))
    const recurring = (month) => {
      const period = { id: 'plan', revision: 0, month, startDay: 5 }
      return ledgerWrite('app.apply_recurring', month, period, tx => saveRecurringEntry(tx, month, period, {
        type: 'expense', amount: 2000, asset_id: 'bank', category_id: 'cat', date: month + '-06',
      }))
    }
    const transfer = (await save('move', move)).transaction
    await save('loan', payment)
    await recurring('2024-01')
    const expense = (await recurring('2024-02')).transaction
    const beforeDelete = readState(source)
    for (const entry of [transfer, expense]) {
      const key = 'remove-' + entry.id
      const input = { transaction_id: entry.id }
      await ledgerWrite('delete_transaction', key, input, async tx =>
        deleteTransaction(tx, key, await selectTransaction(tx, input)))
    }
    return { beforeDelete, transfer, expense }
  } finally {
    db.close()
  }
}

// Use the SQLite backup API, preserving the audit rowids used to order
// checkpoint and deletion events. Never replace an existing destination.
async function clone(from, to) {
  const db = new DatabaseSync(from, { readOnly: true })
  try {
    writeFileSync(to, '', { flag: 'wx', mode: 0o600 })
    await backup(db, to)
  } finally {
    db.close()
  }
}

function readState(path) {
  const db = new DatabaseSync(path, { readOnly: true })
  try {
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok')
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
    const schema = db.prepare("SELECT type,name,sql FROM sqlite_schema ORDER BY type,name").all()
    const tables = {}
    for (const { type, name } of schema) {
      if (type !== 'table' || name.startsWith('sqlite_')) continue
      assert.match(name, /^\w+$/)
      const audit = name === 'ledger_audit' ? 'rowid AS sequence,' : ''
      tables[name] = db.prepare(`SELECT ${audit} * FROM "${name}" ORDER BY rowid`).all()
    }
    return { schema, tables }
  } finally {
    db.close()
  }
}

function run(path, args, success = true) {
  const result = spawnSync(process.execPath, ['--import', 'tsx', cli, ...args], {
    env: { PATH: process.env.PATH, TURSO_DATABASE_URL: pathToFileURL(path).href },
    encoding: 'utf8', timeout: 30000,
  })
  assert.ifError(result.error)
  assert.equal(result.status, success ? 0 : 1, result.stderr || 'unexpected restore success')
  if (success) return JSON.parse(result.stdout)
  assert.equal(result.stdout, '')
  return result.stderr
}

function checkTotals({ tables }, transactions, writes, bank) {
  assert.equal(tables.transactions.length, transactions)
  assert.equal(tables.ledger_audit.length, writes)
  assert.equal(tables.ledger_requests.length, writes)
  const balances = Object.fromEntries(tables.assets.map(row => [row.id, row.balance]))
  assert.deepEqual(balances, { bank, goal: 50000, loan: -25500 })
}

function changeCopy(path, sql) {
  assert.ok(path !== source && path !== snapshot && existsSync(path))
  const db = new DatabaseSync(path)
  try { db.exec(sql) } finally { db.close() }
}

async function check() {
  const { beforeDelete, transfer, expense } = await seed()
  const original = readState(source)
  const sourceBytes = readFileSync(source)
  const names = Object.keys(original.tables)
  assert.equal(names.filter(name => name.startsWith('work_auth_')).length, 13)
  assert.equal(names.length, 28)
  checkTotals(beforeDelete, 4, 4, 180700)
  checkTotals(original, 2, 6, 193000)
  await clone(source, snapshot)
  const snapshotBytes = readFileSync(snapshot)
  assert.deepEqual(readState(snapshot), original)
  await clone(snapshot, recovery)
  assert.deepEqual(readState(recovery), original)
  await assert.rejects(clone(snapshot, recovery), { code: 'EEXIST' })
  const audit = entry => original.tables.ledger_audit.find(row =>
    row.entity_id === entry.id && row.action === 'delete').id
  const preview = ['--audit-id', audit(transfer)]
  const apply = (entry, key) => ['--audit-id', audit(entry), '--apply', '--request-id', key]
  const missing = join(dir, 'missing.db')
  run(missing, preview, false)
  assert.equal(existsSync(missing), false)
  for (const args of [
    [...preview, '--request-id', '--apply'], [...preview, '--apply'],
    [...preview, ...apply(transfer, 'bad')], [...apply(transfer, 'bad'), '--unknown'],
    apply(transfer, 'move'), apply(transfer, 'legacy'),
  ]) run(recovery, args, false)
  assert.deepEqual(readState(recovery), original)
  console.log('Full restore PASS: schema, 28 tables, row order, balances, links, request keys and target isolation')

  // Startup migrations would delete this row. A rejected write must also
  // roll back the recurring claim, balance, audit and request together.
  const failed = join(dir, 'failed.db')
  await clone(snapshot, failed)
  changeCopy(failed, `
    INSERT INTO categories (id,type,name,is_system) VALUES ('old','expense','old',1);
    CREATE TRIGGER reject_restore BEFORE INSERT ON ledger_requests BEGIN SELECT RAISE(ABORT,'fixture'); END;
  `)
  const unchanged = readState(failed)
  const bytes = readFileSync(failed)
  const dry = run(failed, preview)
  assert.equal(dry.dry_run, true)
  assert.equal(dry.audit.entity_id, transfer.id)
  assert.deepEqual(readFileSync(failed), bytes)
  assert.match(run(failed, apply(expense, 'recover-plan'), false), /fixture/)
  assert.deepEqual(readState(failed), unchanged)
  changeCopy(failed, 'DROP TRIGGER reject_restore')
  assert.equal(run(failed, apply(expense, 'recover-plan')).duplicate, false)
  assert.equal(readState(failed).tables.categories.length, 2)
  for (const [label, mutation] of Object.entries({
    identity: "json_set(before_json,'$.id','other')",
    effect: "json_set(before_json,'$.balance_effects.goal','false')",
    invalid: "'broken-json'",
  })) {
    const damaged = join(dir, label + '.db')
    await clone(snapshot, damaged)
    changeCopy(damaged, `UPDATE ledger_audit SET before_json=${mutation} WHERE id='${audit(transfer)}'`)
    const state = readState(damaged)
    run(damaged, preview, false)
    run(damaged, apply(transfer, 'damaged'), false)
    assert.deepEqual(readState(damaged), state)
  }
  changeCopy(failed, "DELETE FROM assets WHERE id='goal'")
  const missingAsset = readState(failed)
  run(failed, preview, false)
  run(failed, apply(transfer, 'missing-asset'), false)
  assert.deepEqual(readState(failed), missingAsset)

  const first = run(recovery, apply(transfer, 'recover-transfer'))
  assert.equal(first.duplicate, false)
  assert.equal(first.transaction.id, transfer.id)
  checkTotals(readState(recovery), 3, 7, 182700)
  run(recovery, apply(expense, 'recover-plan'))
  const restored = readState(recovery)
  checkTotals(restored, 4, 8, 180700)
  for (const [name, rows] of Object.entries(beforeDelete.tables)) {
    if (name === 'ledger_audit' || name === 'ledger_requests') continue
    const ordered = list => list.map(row => JSON.stringify(row)).sort()
    assert.deepEqual(ordered(restored.tables[name]), ordered(rows), name)
  }
  for (const name of ['ledger_audit', 'ledger_requests']) {
    const rows = original.tables[name]
    assert.deepEqual(restored.tables[name].slice(0, rows.length), rows)
    assert.equal(restored.tables[name].length, rows.length + 2)
  }
  const retry = join(dir, 'retry.db')
  await clone(recovery, retry)
  const replay = run(retry, apply(transfer, 'recover-transfer'))
  assert.equal(replay.duplicate, true)
  assert.equal(replay.committed_at, first.committed_at)
  run(retry, apply(expense, 'recover-transfer'), false)
  run(retry, apply(transfer, 'different-key'), false)
  assert.deepEqual(readState(retry), restored)
  assert.deepEqual(readFileSync(source), sourceBytes)
  assert.deepEqual(readFileSync(snapshot), snapshotBytes)
  console.log('Single restore PASS: dry-run, rollback, audit validation, transfer fee, checkpoints, recurring period and retry')
}

try {
  await check()
} finally {
  rmSync(dir, { recursive: true, force: true })
}
