import db from '@/lib/db'
import { validateTransactionInput } from '@/lib/finance'
import { requestKey } from '@/lib/ledger-api'
import { fail, koreaToday } from '@/lib/ledger-errors'
import { ledgerWrite, onlyFields, transactionInput, type LedgerTx } from '@/lib/ledger-service'
import type { Asset, Category, RecurringTransaction } from '@/lib/types'
import { generateId } from '@/lib/utils'
import { checkTemplateRevision, requireRecurringDay, templateRevision } from './validation'

export function rowToRecurring(row: Record<string, unknown>): RecurringTransaction {
  const { months, latest, ...template } = row
  return {
    ...template, enabled: Boolean(row.enabled),
    last_applied_month: latest ?? row.last_applied_month,
    ...(typeof months === 'string' && { applied_months: months.split(',') }),
  } as RecurringTransaction
}

async function findTemplate(id: string, client: LedgerTx | typeof db) {
  const { rows } = await client.execute({ sql: 'SELECT * FROM recurring_transactions WHERE id=?', args: [id] })
  if (!rows[0]) fail('NOT_FOUND', '반복 거래를 찾을 수 없습니다.')
  return rowToRecurring(rows[0])
}

// Keep this check inside ledgerWrite so committed retries are returned first.
export async function checkedTemplate(tx: LedgerTx, id: string, revision: unknown) {
  const current = await findTemplate(id, tx)
  checkTemplateRevision(current.revision, templateRevision(revision))
  return current
}

export async function readTemplateInput(req: Request): Promise<Record<string, unknown>> {
  const raw = await req.text()
  if (req.method === 'DELETE' && !raw) return {}
  let body
  try { body = JSON.parse(raw) } catch { fail('INVALID_INPUT', '반복 거래 정보를 확인해주세요.') }
  if (!body || typeof body !== 'object' || Array.isArray(body))
    fail('INVALID_INPUT', '반복 거래 정보를 입력해주세요.')
  return body
}

async function readFields(req: Request, editing: boolean) {
  const body = await readTemplateInput(req)
  if (!Object.keys(body).some(key => key !== 'revision'))
    fail('INVALID_INPUT', '반복 거래 정보를 입력해주세요.')
  onlyFields(body, [
    'type', 'amount', 'category_id', 'asset_id', 'from_asset_id', 'to_asset_id', 'content', 'note',
    'fee', 'day_of_month', 'enabled', ...(editing ? ['last_applied_month', 'revision'] : []),
  ])
  if (body.enabled !== undefined && typeof body.enabled !== 'boolean')
    fail('INVALID_INPUT', '활성화 여부를 확인해주세요.')
  if (body.fee === null) fail('INVALID_INPUT', '수수료를 원 단위 정수로 입력해주세요.')
  const month = body.last_applied_month
  if (month !== undefined && (typeof month !== 'string' || (month && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month))))
    fail('INVALID_DATE', '마지막 적용 월을 확인해주세요.')
  return body as Partial<RecurringTransaction>
}

export async function saveTemplate(req: Request, id?: string) {
  const input = await readFields(req, !!id)
  const { revision, ...fields } = input
  const operation = id ? 'app.update_recurring' : 'app.create_recurring'
  const result = await ledgerWrite(operation, requestKey(req), { id: id ?? null, fields: input }, async tx => {
    const current = id ? await checkedTemplate(tx, id, revision) : null
    // A broken asset/category link must not prevent disabling an old template.
    if (current && fields.enabled === false && Object.keys(fields).length === 1) {
      await tx.execute({ sql: 'UPDATE recurring_transactions SET enabled=0,revision=revision+1 WHERE id=?', args: [current.id] })
      return { template_id: current.id }
    }

    const next = { day_of_month: 1, enabled: true, last_applied_month: '', ...current, ...fields }
    // Legacy clients can send a last-applied marker on edit. Preserve earlier applications.
    if (current && fields.last_applied_month !== undefined && fields.last_applied_month !== current.last_applied_month) {
      if (fields.last_applied_month < current.last_applied_month)
        fail('CONFLICT', '이미 적용된 반복 거래의 마지막 적용 월은 앞당길 수 없습니다.')
      await tx.execute({
        sql: 'INSERT OR IGNORE INTO recurring_applications (recurring_id, month) VALUES (?, ?)',
        args: [current.id, fields.last_applied_month],
      })
    }
    requireRecurringDay(next.day_of_month)
    // Use the same amount, fee, transaction type and text rules as the eventual ledger entry.
    // The actual date is chosen only when applying the template.
    const entry = transactionInput({
      date: koreaToday(), type: next.type, amount: next.amount, fee: next.fee,
      asset_id: next.asset_id, from_asset_id: next.from_asset_id, to_asset_id: next.to_asset_id,
      category_id: next.category_id, content: next.content, note: next.note,
    })
    const assets = (await tx.execute('SELECT id, group_type, balance FROM assets')).rows as unknown as Asset[]
    const categories = (await tx.execute('SELECT id, type, visible FROM categories')).rows as unknown as Category[]
    const error = validateTransactionInput(entry, assets, categories, current ? [current.category_id] : [])
    if (error) fail('INVALID_TRANSACTION', error)

    const templateId = current?.id ?? generateId('rec')
    const args = [
      entry.type, entry.amount, entry.category_id, entry.asset_id, entry.from_asset_id, entry.to_asset_id,
      entry.content, entry.note, entry.fee, next.day_of_month, next.enabled ? 1 : 0, next.last_applied_month,
    ]
    if (current) {
      await tx.execute({
        sql: `UPDATE recurring_transactions SET type=?,amount=?,category_id=?,asset_id=?,from_asset_id=?,
              to_asset_id=?,content=?,note=?,fee=?,day_of_month=?,enabled=?,last_applied_month=?,revision=revision+1 WHERE id=?`,
        args: [...args, templateId],
      })
    } else {
      await tx.execute({
        sql: `INSERT INTO recurring_transactions
              (type,amount,category_id,asset_id,from_asset_id,to_asset_id,content,note,fee,day_of_month,
               enabled,last_applied_month,id,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        args: [...args, templateId, new Date().toISOString()],
      })
    }
    return { template_id: templateId }
  })
  // A delayed retry must never return an older value or resurrect a deleted template.
  return findTemplate(result.template_id as string, db)
}
