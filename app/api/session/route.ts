import { NextResponse } from 'next/server'
import { ownerApi } from '@/lib/ledger-api'

export const dynamic = 'force-dynamic'

// ownerApi has already refused an ended login. Its header tells how long this one lasts.
export const GET = ownerApi(async () => new NextResponse(null, { status: 204 }))

export const DELETE = ownerApi(async request => {
  const { getWorkAuth } = await import('@/lib/work-auth')
  const auth = await getWorkAuth()
  if (!auth) return new NextResponse(null, { status: 204 })
  const { headers } = request
  const response = await auth.api.signOut({ headers, asResponse: true })
  // Sign-out reports success even when the stored session could not be deleted.
  if (await auth.api.getSession({ headers })) throw new Error('The session is still open')
  return response
})
