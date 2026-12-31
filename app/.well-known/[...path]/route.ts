import { workAuthResponse } from '@/lib/work-auth'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  return workAuthResponse(request, 'OAuth is not configured')
}
