import { ownerApi, requestKey } from '@/lib/ledger-api'
import { NextRequest, NextResponse } from 'next/server'
import { ledgerWrite } from '@/lib/ledger-service'
import { fail } from '@/lib/ledger-errors'
import { wishlistFields } from '../validation'

type Context = { params: Promise<{ id: string }> }

export const PATCH = ownerApi(async (req: NextRequest, { params }: Context) => {
  const { id } = await params
  const fields = wishlistFields(await req.json().catch(() => null))
  const result = await ledgerWrite('app.update_wishlist', requestKey(req), { id, fields }, async tx => {
    const updated = await tx.execute({
      sql: `UPDATE wishlist SET type=COALESCE(?,type), name=COALESCE(?,name), price=COALESCE(?,price),
            priority=COALESCE(?,priority), target_date=COALESCE(?,target_date),
            is_done=COALESCE(?,is_done), memo=COALESCE(?,memo) WHERE id=? RETURNING *`,
      args: [fields.type ?? null, fields.name ?? null, fields.price ?? null, fields.priority ?? null,
        fields.target_date ?? null, fields.is_done === undefined ? null : Number(fields.is_done), fields.memo ?? null, id],
    })
    const row = updated.rows[0]
    if (!row) fail('NOT_FOUND', '해당 항목을 찾을 수 없습니다.')
    return { item: { ...row, is_done: Boolean(row.is_done) } }
  })
  return NextResponse.json(result.item)
})

export const DELETE = ownerApi(async (req: NextRequest, { params }: Context) => {
  const { id } = await params
  await ledgerWrite('app.delete_wishlist', requestKey(req), { id }, async tx => {
    const deleted = await tx.execute({ sql: 'DELETE FROM wishlist WHERE id=?', args: [id] })
    if (!deleted.rowsAffected) fail('NOT_FOUND', '해당 항목을 찾을 수 없습니다.')
    return { ok: true }
  })
  return NextResponse.json({ ok: true })
})
