import { ownerApi, requestKey } from '@/lib/ledger-api'
import { ledgerWrite } from '@/lib/ledger-service'
import { NextRequest, NextResponse } from 'next/server'
import { saveTemplate } from '../template'

export const dynamic = 'force-dynamic'

async function handlePATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return NextResponse.json(await saveTemplate(req, id))
}

async function handleDELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  await ledgerWrite('app.delete_recurring', requestKey(req), { id }, async tx => {
    await tx.execute({ sql: 'DELETE FROM recurring_entries WHERE recurring_id=?', args: [id] })
    await tx.execute({ sql: 'DELETE FROM recurring_applications WHERE recurring_id=?', args: [id] })
    await tx.execute({ sql: 'DELETE FROM recurring_transactions WHERE id=?', args: [id] })
    return { template_id: id }
  })
  return NextResponse.json({ ok: true })
}

export const PATCH = ownerApi(handlePATCH)
export const DELETE = ownerApi(handleDELETE)
