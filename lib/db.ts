import { createClient } from '@libsql/client'
import type { Transaction, Asset } from './types'
import { DEBT_TYPES, assetBalanceDelta, normalizeAssetBalance } from './finance'

const db = createClient({
  url: process.env.TURSO_DATABASE_URL!,
  authToken: process.env.TURSO_AUTH_TOKEN,
})

export default db

const debtTypesSql = DEBT_TYPES.map(() => '?').join(',')

function signedBalanceSql(column = 'balance') {
  return `CASE WHEN group_type IN (${debtTypesSql}) AND ${column} > 0 THEN -${column} ELSE ${column} END`
}

async function updateAssetBalance(assetId: string, delta: number, txDate: string) {
  await db.execute({
    sql: `UPDATE assets
          SET balance = ${signedBalanceSql()} + ?
          WHERE id = ?
            AND (balance_date = '' OR ? > balance_date)`,
    args: [...DEBT_TYPES, delta, assetId, txDate],
  })
}

// initDb는 매 요청마다 호출되지만 마이그레이션은 인스턴스 수명 동안 한 번이면 충분하다.
// Vercel Fluid Compute에서 함수 인스턴스가 재사용되면 promise가 캐시돼 Turso 왕복을 전부 스킵한다.
// 실패 시 캐시를 비워 다음 요청이 재시도하도록 한다.
let _initPromise: Promise<void> | null = null

export function initDb(): Promise<void> {
  if (!_initPromise) {
    _initPromise = _doInit().catch(err => {
      _initPromise = null
      throw err
    })
  }
  return _initPromise
}

async function _doInit() {
  await db.executeMultiple(`
    CREATE TABLE IF NOT EXISTS transactions (
      id            TEXT    PRIMARY KEY,
      date          TEXT    NOT NULL,
      type          TEXT    NOT NULL,
      category_id   TEXT    NOT NULL DEFAULT '',
      asset_id      TEXT    NOT NULL DEFAULT '',
      content       TEXT    NOT NULL DEFAULT '',
      amount        INTEGER NOT NULL DEFAULT 0,
      note          TEXT    NOT NULL DEFAULT '',
      from_asset_id TEXT    NOT NULL DEFAULT '',
      to_asset_id   TEXT    NOT NULL DEFAULT '',
      fee           INTEGER NOT NULL DEFAULT 0,
      created_at    TEXT    NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_transactions_date ON transactions (date);

    CREATE TABLE IF NOT EXISTS categories (
      id   TEXT    PRIMARY KEY,
      type TEXT    NOT NULL,
      name TEXT    NOT NULL,
      icon TEXT    NOT NULL DEFAULT '',
      ord  INTEGER NOT NULL DEFAULT 0,
      visible   INTEGER NOT NULL DEFAULT 1,
      is_system INTEGER NOT NULL DEFAULT 0,
      essentiality TEXT NOT NULL DEFAULT 'wants',
      budget_excluded INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS budgets (
      year        INTEGER NOT NULL,
      month       INTEGER NOT NULL,
      category_id TEXT    NOT NULL,
      amount      INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (year, month, category_id)
    );

    CREATE TABLE IF NOT EXISTS assets (
      id              TEXT    PRIMARY KEY,
      group_type      TEXT    NOT NULL,
      group_name      TEXT    NOT NULL DEFAULT '',
      name            TEXT    NOT NULL,
      balance         INTEGER NOT NULL DEFAULT 0,
      balance_date    TEXT    NOT NULL DEFAULT '',
      ord             INTEGER NOT NULL DEFAULT 0,
      visible           INTEGER NOT NULL DEFAULT 1,
      track_detail      INTEGER NOT NULL DEFAULT 0,
      savings_tracking  INTEGER NOT NULL DEFAULT 0,
      principal       INTEGER NOT NULL DEFAULT 0,
      interest_rate   REAL    NOT NULL DEFAULT 0,
      start_date      TEXT    NOT NULL DEFAULT '',
      end_date        TEXT    NOT NULL DEFAULT '',
      payment_day     INTEGER NOT NULL DEFAULT 0,
      monthly_payment INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS savings_goals (
      id             TEXT    PRIMARY KEY,
      name           TEXT    NOT NULL,
      target_amount  INTEGER NOT NULL DEFAULT 0,
      current_amount INTEGER NOT NULL DEFAULT 0,
      target_date    TEXT    NOT NULL DEFAULT '',
      asset_id       TEXT    NOT NULL DEFAULT '',
      memo           TEXT    NOT NULL DEFAULT '',
      created_at     TEXT    NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS wishlist (
      id          TEXT    PRIMARY KEY,
      type        TEXT    NOT NULL DEFAULT 'wish',
      name        TEXT    NOT NULL,
      price       INTEGER NOT NULL DEFAULT 0,
      priority    INTEGER NOT NULL DEFAULT 2,
      target_date TEXT    NOT NULL DEFAULT '',
      is_done     INTEGER NOT NULL DEFAULT 0,
      revision    INTEGER NOT NULL DEFAULT 0,
      memo        TEXT    NOT NULL DEFAULT '',
      created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS recurring_transactions (
      id                 TEXT    PRIMARY KEY,
      revision           INTEGER NOT NULL DEFAULT 0,
      type               TEXT    NOT NULL,
      amount             INTEGER NOT NULL DEFAULT 0,
      category_id        TEXT    NOT NULL DEFAULT '',
      asset_id           TEXT    NOT NULL DEFAULT '',
      from_asset_id      TEXT    NOT NULL DEFAULT '',
      to_asset_id        TEXT    NOT NULL DEFAULT '',
      content            TEXT    NOT NULL DEFAULT '',
      note               TEXT    NOT NULL DEFAULT '',
      fee                INTEGER NOT NULL DEFAULT 0,
      day_of_month       INTEGER NOT NULL DEFAULT 1,
      enabled            INTEGER NOT NULL DEFAULT 1,
      last_applied_month TEXT    NOT NULL DEFAULT '',
      created_at         TEXT    NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS memos (
      id         TEXT    PRIMARY KEY,
      date       TEXT    NOT NULL DEFAULT '',
      title      TEXT    NOT NULL DEFAULT '',
      content    TEXT    NOT NULL DEFAULT '',
      color      TEXT    NOT NULL DEFAULT '',
      pinned     INTEGER NOT NULL DEFAULT 0,
      created_at TEXT    NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS work_receipt_requests (
      request_id TEXT PRIMARY KEY,
      payload_hash TEXT NOT NULL,
      response_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ledger_requests (
      request_id TEXT PRIMARY KEY,
      payload_hash TEXT NOT NULL,
      response_json TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS recurring_applications (
      recurring_id TEXT NOT NULL,
      month TEXT NOT NULL,
      PRIMARY KEY (recurring_id, month)
    );

    CREATE TABLE IF NOT EXISTS ledger_audit (
      id TEXT PRIMARY KEY,
      request_id TEXT NOT NULL,
      action TEXT NOT NULL,
      entity TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      before_json TEXT NOT NULL,
      after_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_ledger_audit_entity ON ledger_audit(entity,entity_id,created_at);
    CREATE TABLE IF NOT EXISTS ledger_balance_effects (
      transaction_id TEXT NOT NULL,
      asset_id TEXT NOT NULL,
      applied INTEGER NOT NULL,
      PRIMARY KEY (transaction_id,asset_id)
    );

    CREATE TABLE IF NOT EXISTS ai_reports (
      id         TEXT    PRIMARY KEY,
      year       INTEGER NOT NULL,
      month      INTEGER NOT NULL,
      content    TEXT    NOT NULL DEFAULT '',
      created_at TEXT    NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT    NOT NULL DEFAULT (datetime('now')),
      UNIQUE(year, month)
    );

  `)

  // Keep links after a transaction is deleted so an audit restore can reclaim the
  // correct month. The old manual-entry receipts lack template IDs. Do not infer
  // links from equal dates, amounts or descriptions.
  const linked = await db.execute('PRAGMA table_info(recurring_entries)')
  if (!linked.rows.length) {
    await db.batch([
      `CREATE TABLE IF NOT EXISTS recurring_entries (
         transaction_id TEXT PRIMARY KEY NOT NULL,
         recurring_id TEXT NOT NULL,
         month TEXT NOT NULL,
         month_start_day INTEGER
       )`,
      'CREATE INDEX IF NOT EXISTS idx_recurring_entries_month ON recurring_entries(recurring_id,month)',
      `INSERT OR IGNORE INTO recurring_applications (recurring_id, month)
       SELECT id, last_applied_month FROM recurring_transactions WHERE last_applied_month <> ''`,
      // Former home-screen keys have the form recurring:<id>:YYYY-MM.
      `INSERT OR IGNORE INTO recurring_entries (transaction_id, recurring_id, month)
       SELECT json_extract(l.response_json, '$.transaction.id'), r.id, substr(l.request_id, -7)
       FROM ledger_requests l JOIN recurring_transactions r
         ON r.id = substr(l.request_id, 11, length(l.request_id) - 18)
       WHERE l.request_id GLOB 'recurring:*:????-??'
         AND CASE WHEN json_valid(l.response_json) THEN
           json_extract(l.response_json, '$.applied_month') = substr(l.request_id, -7)
           AND json_type(l.response_json, '$.transaction.id') = 'text'
           AND json_extract(l.response_json, '$.transaction.id') <> ''
         END`,
      `DELETE FROM recurring_applications WHERE (recurring_id,month) IN
       (SELECT recurring_id,month FROM recurring_entries)`,
      `INSERT OR IGNORE INTO recurring_applications (recurring_id, month)
       SELECT e.recurring_id,e.month FROM recurring_entries e JOIN transactions t ON t.id=e.transaction_id`,
      `UPDATE recurring_transactions AS r
       SET last_applied_month = COALESCE((SELECT MAX(month) FROM recurring_applications WHERE recurring_id=r.id), '')
       WHERE r.id IN (SELECT recurring_id FROM recurring_entries)`,
    ], 'write')
  } else if (!linked.rows.some(column => column.name === 'month_start_day')) {
    // Old links have an exact applied month but no record of the user's cutoff day.
    try {
      await db.execute('ALTER TABLE recurring_entries ADD COLUMN month_start_day INTEGER')
    } catch (error) {
      const columns = await db.execute('PRAGMA table_info(recurring_entries)')
      if (!columns.rows.some(column => column.name === 'month_start_day')) throw error
    }
  }

  for (const table of ['wishlist', 'recurring_transactions']) {
    const columns = () => db.execute(`PRAGMA table_info(${table})`)
    if ((await columns()).rows.some(column => column.name === 'revision')) continue
    try {
      await db.execute(`ALTER TABLE ${table} ADD COLUMN revision INTEGER NOT NULL DEFAULT 0`)
    } catch (error) {
      // Another instance may have completed the same upgrade.
      if (!(await columns()).rows.some(column => column.name === 'revision')) throw error
    }
  }

  const categoryColumns = await db.execute('PRAGMA table_info(categories)')
  const columnNames = new Set(categoryColumns.rows.map(row => String((row as Record<string, unknown>).name ?? '')))
  if (!columnNames.has('visible')) {
    await db.execute('ALTER TABLE categories ADD COLUMN visible INTEGER NOT NULL DEFAULT 1')
  }
  if (!columnNames.has('is_system')) {
    await db.execute('ALTER TABLE categories ADD COLUMN is_system INTEGER NOT NULL DEFAULT 0')
  }
  // 50/30/20 필수성 분류 (Phase 7). 카테고리 관리에서 사용자가 명시적으로 관리한다.
  // 분류 규칙은 SCHEMA.md `categories.essentiality` / `MonthlyReport.essentialityBreakdown`.
  if (!columnNames.has('essentiality')) {
    await db.execute("ALTER TABLE categories ADD COLUMN essentiality TEXT NOT NULL DEFAULT 'wants'")
  }
  // 예산 비대상 플래그 (경조사 등 불규칙 지출). SCHEMA.md `Budget` / REPORT_SPEC §5(d).
  if (!columnNames.has('budget_excluded')) {
    await db.execute('ALTER TABLE categories ADD COLUMN budget_excluded INTEGER NOT NULL DEFAULT 0')
  }
  // 카테고리별 기본 자산 — 거래 입력 시 이 카테고리 선택 → 자동 선택. SCHEMA.md `Category.default_asset_id`.
  if (!columnNames.has('default_asset_id')) {
    await db.execute("ALTER TABLE categories ADD COLUMN default_asset_id TEXT NOT NULL DEFAULT ''")
  }

  const assetColumns = await db.execute('PRAGMA table_info(assets)')
  const assetColumnNames = new Set(assetColumns.rows.map(row => String((row as Record<string, unknown>).name ?? '')))
  if (!assetColumnNames.has('balance_date')) {
    await db.execute("ALTER TABLE assets ADD COLUMN balance_date TEXT NOT NULL DEFAULT ''")
  }
  if (!assetColumnNames.has('savings_tracking')) {
    await db.execute('ALTER TABLE assets ADD COLUMN savings_tracking INTEGER NOT NULL DEFAULT 0')
    await db.execute("UPDATE assets SET savings_tracking = 1 WHERE group_type = 'savings'")
  }
  if (!assetColumnNames.has('target_balance_enabled')) {
    await db.execute('ALTER TABLE assets ADD COLUMN target_balance_enabled INTEGER NOT NULL DEFAULT 0')
  }
  if (!assetColumnNames.has('target_balance')) {
    await db.execute('ALTER TABLE assets ADD COLUMN target_balance INTEGER NOT NULL DEFAULT 0')
  }

  // 하드코딩 시스템 카테고리 제거 마이그레이션 (is_system=1 이면 삭제, 연결 거래는 미분류로)
  const sysResult = await db.execute("SELECT COUNT(*) as cnt FROM categories WHERE is_system = 1")
  if (Number((sysResult.rows[0] as Record<string, unknown>).cnt) > 0) {
    await db.execute("DELETE FROM categories WHERE is_system = 1")
    await db.execute("UPDATE transactions SET category_id = '' WHERE category_id != '' AND category_id NOT IN (SELECT id FROM categories)")
    await db.execute("UPDATE recurring_transactions SET category_id = '', revision=revision+1 WHERE category_id != '' AND category_id NOT IN (SELECT id FROM categories)")
  }

  await db.execute({
    sql: `UPDATE assets SET balance = -ABS(balance) WHERE group_type IN (${debtTypesSql}) AND balance > 0`,
    args: DEBT_TYPES,
  })
}

export async function applyTransactionBalance(
  tx: Pick<Transaction, 'date' | 'type' | 'amount' | 'fee' | 'asset_id' | 'from_asset_id' | 'to_asset_id'>
) {
  await initDb()
  const { date, asset_id, from_asset_id, to_asset_id } = tx
  // 거래 당사자 자산들에 대해 정본 헬퍼(assetBalanceDelta)로 부호 델타를 계산해 반영.
  // 부호 규칙은 finance.ts의 assetBalanceDelta가 단일 소스 — UI 러닝 밸런스와 공유한다.
  const affectedIds = [asset_id, from_asset_id, to_asset_id].filter(
    (id, i, arr) => id && arr.indexOf(id) === i
  )
  for (const id of affectedIds) {
    const delta = assetBalanceDelta(tx, id)
    if (delta !== 0) await updateAssetBalance(id, delta, date)
  }
}

export async function reverseTransactionBalance(
  tx: Pick<Transaction, 'date' | 'type' | 'amount' | 'fee' | 'asset_id' | 'from_asset_id' | 'to_asset_id'>
) {
  const reversed = { ...tx, amount: -tx.amount, fee: -(tx.fee ?? 0) }
  await applyTransactionBalance(reversed as typeof tx)
}

export function rowToAsset(row: Record<string, unknown>): Asset {
  const groupType = row.group_type as Asset['group_type']
  const balance = normalizeAssetBalance(groupType, Number(row.balance ?? 0))
  return {
    id: row.id as string,
    group_type: groupType,
    group_name: row.group_name as string,
    name: row.name as string,
    balance,
    balance_date: row.balance_date as string,
    order: row.ord as number,
    visible: Boolean(row.visible),
    track_detail: Boolean(row.track_detail),
    savings_tracking: Boolean(row.savings_tracking),
    target_balance_enabled: Boolean(row.target_balance_enabled),
    target_balance: Number(row.target_balance ?? 0),
    principal: row.principal as number | undefined,
    interest_rate: row.interest_rate as number | undefined,
    start_date: row.start_date as string | undefined,
    end_date: row.end_date as string | undefined,
    payment_day: row.payment_day as number | undefined,
    monthly_payment: row.monthly_payment as number | undefined,
  }
}
