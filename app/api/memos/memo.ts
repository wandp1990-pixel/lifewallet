import { isDeepStrictEqual } from 'node:util'
import db from '@/lib/db'
import { requestKey } from '@/lib/ledger-api'
import { fail, validDate } from '@/lib/ledger-errors'
import { ledgerWrite, type LedgerTx } from '@/lib/ledger-service'
import type { Memo } from '@/lib/types'
import { generateId } from '@/lib/utils'

type MemoFields = Omit<Memo, 'id' | 'created_at'>

export function rowToMemo(row: Record<string, unknown>): Memo {
  return {
    id: row.id as string,
    date: (row.date as string) ?? '',
    title: (row.title as string) ?? '',
    content: (row.content as string) ?? '',
    color: (row.color as string) ?? '',
    pinned: Boolean(row.pinned),
    created_at: row.created_at as string,
  }
}

export async function readMemoInput(req: Request): Promise<Record<string, unknown>> {
  const raw = await req.text()
  if (!raw && req.method === 'DELETE') return {}
  let body
  try { body = JSON.parse(raw) } catch { fail('INVALID_INPUT', '메모 입력 형식을 확인해 주세요.') }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    fail('INVALID_INPUT', '메모 입력 형식을 확인해 주세요.')
  }
  return body
}

function memoFields(body: Record<string, unknown>) {
  const fields: Partial<MemoFields> = {}
  for (const key of ['date', 'title', 'content', 'color'] as const) {
    const value = body[key]
    if (value === undefined) continue
    if (typeof value !== 'string') fail('INVALID_INPUT', '메모 입력 형식을 확인해 주세요.')
    fields[key] = value.trim()
  }
  if (fields.date && !validDate(fields.date)) fail('INVALID_DATE', '메모 날짜를 확인해 주세요.')
  if (fields.color && !/^#[0-9a-f]{6}$/i.test(fields.color)) fail('INVALID_INPUT', '메모 색상을 확인해 주세요.')
  if (body.pinned !== undefined) {
    if (typeof body.pinned !== 'boolean') fail('INVALID_INPUT', '고정 여부를 확인해 주세요.')
    fields.pinned = body.pinned
  }
  if (!Object.keys(fields).length) fail('INVALID_INPUT', '메모 정보를 입력해 주세요.')
  return fields
}

export async function findMemo(id: string, client: LedgerTx | typeof db, previous?: unknown): Promise<Memo> {
  const { rows } = await client.execute({ sql: 'SELECT * FROM memos WHERE id=?', args: [id] })
  if (!rows[0]) fail('NOT_FOUND', '해당 메모를 찾을 수 없습니다.')
  const current = rowToMemo(rows[0])
  if (previous !== undefined && !isDeepStrictEqual(previous, current))
    fail('CONFLICT', '다른 곳에서 메모가 변경됐습니다. 최신 내용을 확인해 주세요.')
  return current
}

export async function saveMemo(req: Request, id?: string): Promise<Memo> {
  const body = await readMemoInput(req)
  const fields = memoFields(body)
  const previous = id ? body.previous : undefined
  const operation = id ? 'app.update_memo' : 'app.create_memo'
  const payload = { id: id ?? null, fields, ...(previous !== undefined && { previous }) }
  const result = await ledgerWrite(operation, requestKey(req), payload, async tx => {
    const current = id ? await findMemo(id, tx, previous) : {
      id: generateId('memo'), date: '', title: '', content: '', color: '', pinned: false,
      created_at: new Date().toISOString(),
    }
    const memo = { ...current, ...fields }
    if (!memo.title.trim() && !memo.content.trim()) fail('INVALID_INPUT', '제목이나 내용을 입력해 주세요.')
    const args = [memo.date, memo.title, memo.content, memo.color, memo.pinned ? 1 : 0]
    if (id) {
      await tx.execute({
        sql: 'UPDATE memos SET date=?,title=?,content=?,color=?,pinned=? WHERE id=?',
        args: [...args, id],
      })
    } else {
      await tx.execute({
        sql: 'INSERT INTO memos (id,date,title,content,color,pinned,created_at) VALUES (?,?,?,?,?,?,?)',
        args: [memo.id, ...args, memo.created_at],
      })
    }
    // 삭제한 메모 본문이 재시도 기록에 남지 않도록 ID만 저장한다.
    return { memo_id: memo.id }
  })
  return findMemo(result.memo_id as string, db)
}
