import { ownerApi, requestKey } from '@/lib/ledger-api'
import { NextRequest, NextResponse } from 'next/server'
import db, { initDb } from '@/lib/db'
import { generateId } from '@/lib/utils'
import { ledgerWrite } from '@/lib/ledger-service'
import { fail } from '@/lib/ledger-errors'
import type { WishlistItem } from '@/lib/types'
import { findWishlistItem, readWishlistInput, wishlistFields } from './validation'

export const dynamic = 'force-dynamic'

async function handleGET() {
  await initDb()
  const rows = await db.execute('SELECT * FROM wishlist ORDER BY created_at DESC')
  return NextResponse.json(
    rows.rows.map(r => ({ ...r, is_done: Boolean(r.is_done) })),
    { headers: { 'Cache-Control': 'no-store' } }
  )
}

async function handlePOST(req: NextRequest) {
  const fields = wishlistFields(await readWishlistInput(req))
  const { name } = fields
  if (!name) fail('INVALID_INPUT', '항목 이름을 입력해주세요.')
  const result = await ledgerWrite('app.create_wishlist', requestKey(req), fields, async tx => {
    const item: WishlistItem = {
      id: generateId('wsh'), type: fields.type ?? 'wish', name, price: fields.price ?? 0,
      priority: fields.priority ?? 2, target_date: fields.target_date ?? '', is_done: false, revision: 0,
      memo: fields.memo ?? '', created_at: new Date().toISOString(),
    }
    await tx.execute({
      sql: 'INSERT INTO wishlist (id,type,name,price,priority,target_date,is_done,memo,created_at) VALUES (?,?,?,?,?,?,0,?,?)',
      args: [item.id, item.type, name, item.price, item.priority, item.target_date, item.memo, item.created_at],
    })
    return { item: { id: item.id } }
  })
  // Delayed retries must not replay an old price or resurrect a deleted item.
  const { id } = result.item as { id: string }
  return NextResponse.json(await findWishlistItem(id), { status: 201 })
}

export const GET = ownerApi(handleGET)
export const POST = ownerApi(handlePOST)
