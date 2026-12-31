import { workAuthResponse } from '@/lib/work-auth'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  return workAuthResponse(request, 'Google 로그인 설정을 준비 중입니다')
}
export const POST = GET
