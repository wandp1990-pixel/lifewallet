import db from '@/lib/db'
import { fail, money, validDate } from '@/lib/ledger-errors'
import type { WishlistItem } from '@/lib/types'

type WishlistFields = Omit<WishlistItem, 'id' | 'created_at' | 'revision'>

export async function findWishlistItem(id: string) {
  const { rows } = await db.execute({ sql: 'SELECT * FROM wishlist WHERE id=?', args: [id] })
  if (!rows[0]) fail('NOT_FOUND', '해당 항목을 찾을 수 없습니다.')
  return { ...rows[0], is_done: Boolean(rows[0].is_done) }
}

export async function readWishlistInput(req: Request): Promise<Record<string, unknown>> {
  const raw = await req.text()
  if (req.method === 'DELETE' && !raw) return {}
  let input
  try { input = JSON.parse(raw) } catch { fail('INVALID_INPUT', '위시리스트 항목을 확인해주세요.') }
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    fail('INVALID_INPUT', '위시리스트 항목을 확인해주세요.')
  }
  return input
}

export function wishlistFields(input: Record<string, unknown>): Partial<WishlistFields> {
  const fields: Partial<WishlistFields> = {}
  if ('name' in input) {
    if (typeof input.name !== 'string' || !input.name.trim()) fail('INVALID_INPUT', '항목 이름을 입력해주세요.')
    fields.name = input.name.trim()
  }
  if ('price' in input) fields.price = money(input.price, '가격')
  if ('type' in input) {
    if (input.type !== 'wish' && input.type !== 'event') fail('INVALID_INPUT', '항목 유형을 확인해주세요.')
    fields.type = input.type
  }
  if ('priority' in input) {
    const p = input.priority
    if (p !== 1 && p !== 2 && p !== 3) fail('INVALID_INPUT', '우선순위를 확인해주세요.')
    fields.priority = p
  }
  if ('target_date' in input) {
    if (input.target_date !== '' && !validDate(input.target_date)) fail('INVALID_DATE', '목표일을 확인해주세요.')
    fields.target_date = input.target_date
  }
  if ('memo' in input) {
    if (typeof input.memo !== 'string') fail('INVALID_INPUT', '메모를 확인해주세요.')
    fields.memo = input.memo.trim()
  }
  if ('is_done' in input) {
    if (typeof input.is_done !== 'boolean') fail('INVALID_INPUT', '완료 여부를 확인해주세요.')
    fields.is_done = input.is_done
  }
  if (!Object.keys(fields).length) fail('INVALID_INPUT', '변경할 항목이 없습니다.')
  return fields
}
