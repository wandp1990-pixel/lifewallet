import { ownerApi, requestKey } from '@/lib/ledger-api'
import { NextRequest, NextResponse } from 'next/server'
import { ledgerWrite, onlyFields, type LedgerTx } from '@/lib/ledger-service'
import { fail } from '@/lib/ledger-errors'
import { findWishlistItem, readWishlistInput, wishlistFields } from '../validation'

type Context = { params: Promise<{ id: string }> }

// Only an unchanged original item is safe for older clients with no revision.
// Compare under the write lock after handling a possible retry of a committed request.
async function checkRevision(tx: LedgerTx, id: string, revision: unknown = 0) {
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0)
    fail('INVALID_INPUT', '위시리스트 항목의 버전을 확인해주세요.')
  const { rows } = await tx.execute({ sql: 'SELECT revision FROM wishlist WHERE id=?', args: [id] })
  if (!rows[0]) fail('NOT_FOUND', '해당 항목을 찾을 수 없습니다.')
  if (rows[0].revision !== revision)
    fail('CONFLICT', '다른 곳에서 위시리스트 항목이 변경됐습니다. 창을 닫고 최신 내용을 확인해주세요.')
}

export const PATCH = ownerApi(async (req: NextRequest, { params }: Context) => {
  const { id } = await params
  const { revision, ...input } = await readWishlistInput(req)
  const fields = wishlistFields(input)
  const payload = revision === undefined ? { id, fields } : { id, fields, revision }
  await ledgerWrite('app.update_wishlist', requestKey(req), payload, async tx => {
    await checkRevision(tx, id, revision)
    await tx.execute({
      sql: `UPDATE wishlist SET type=COALESCE(?,type), name=COALESCE(?,name), price=COALESCE(?,price),
            priority=COALESCE(?,priority), target_date=COALESCE(?,target_date),
            is_done=COALESCE(?,is_done), memo=COALESCE(?,memo), revision=revision+1 WHERE id=?`,
      args: [fields.type ?? null, fields.name ?? null, fields.price ?? null, fields.priority ?? null,
        fields.target_date ?? null, fields.is_done === undefined ? null : Number(fields.is_done), fields.memo ?? null, id],
    })
    return { ok: true }
  })
  return NextResponse.json(await findWishlistItem(id))
})

export const DELETE = ownerApi(async (req: NextRequest, { params }: Context) => {
  const { id } = await params
  const body = await readWishlistInput(req)
  onlyFields(body, ['revision'])
  await ledgerWrite('app.delete_wishlist', requestKey(req), { id, ...body }, async tx => {
    await checkRevision(tx, id, body.revision)
    await tx.execute({ sql: 'DELETE FROM wishlist WHERE id=?', args: [id] })
    return { ok: true }
  })
  return NextResponse.json({ ok: true })
})
