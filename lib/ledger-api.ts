import { randomUUID, timingSafeEqual } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { isWorkOwner } from './work-auth-config'
import { errorResult, LedgerError } from './ledger-errors'
import { SESSION_EXPIRES_HEADER } from './ledger-session'
import { logAuthEvent } from './auth-log'

// This database is one owner's ledger. Never accept a user/owner ID from input.
export function legacyOwnerToken(request: Request) {
  const secret = process.env.WORK_MCP_TOKEN
  if (!secret || secret.length < 32) return false
  const expected = Buffer.from('Bearer ' + secret)
  const actual = Buffer.from(request.headers.get('authorization') ?? '')
  return expected.length === actual.length && timingSafeEqual(expected, actual)
}
export function hasForeignOrigin(request: Request) {
  if (request.headers.get('sec-fetch-site') === 'cross-site') return true
  const origin = request.headers.get('origin')
  if (!origin) return false
  try {
    // Next may normalize request.url to localhost behind its HTTP adapter.
    // Use the actual Host header, never untrusted X-Forwarded-Host.
    const url = new URL(request.url)
    const host = request.headers.get('host')
    if (host && /[\\/@\s]/.test(host)) return true
    const expected = host ? new URL(url.protocol + '//' + host).origin : url.origin
    return origin !== expected
  } catch {
    return true
  }
}
export function ownerApi<T extends unknown[]>(
  handler: (request: NextRequest, ...args: T) => Promise<Response>,
) {
  return async (request: NextRequest, ...args: T): Promise<Response> => {
    const headers = new Headers({ 'Cache-Control': 'no-store' })
    const refuse = (error: string, status: number) => NextResponse.json({ error }, { status, headers })
    if (hasForeignOrigin(request)) return refuse('Forbidden origin', 403)
    if (!legacyOwnerToken(request)) {
      let session
      try {
        const { getWorkAuth } = await import('./work-auth')
        const auth = await getWorkAuth()
        if (!auth) return refuse('소유자 인증 설정이 필요합니다', 503)
        session = await auth.api.getSession({ headers: request.headers })
      } catch (error) {
        // Left to Next, the raw error would reach the server log.
        logAuthEvent('error', 'Session check failed', error)
        return refuse('로그인 상태를 확인하지 못했습니다. 잠시 후 다시 시도해주세요', 503)
      }
      if (!session) return refuse('로그인이 필요합니다', 401)
      if (!isWorkOwner(session.user.email, session.user.emailVerified)) return refuse('Forbidden', 403)
      const secondsLeft = Math.ceil((session.session.expiresAt.getTime() - Date.now()) / 1000)
      if (request.method === 'GET') headers.set(SESSION_EXPIRES_HEADER, String(secondsLeft))
    }
    try {
      const response = await handler(request, ...args)
      headers.forEach((value, name) => response.headers.set(name, value))
      return response
    } catch (error) {
      const detail = errorResult(error, request.method === 'GET'
        ? '불러오지 못했습니다. 잠시 후 다시 시도해주세요.'
        : '처리 결과를 확인하지 못했습니다. 다시 시도해주세요.')
      return NextResponse.json(
        { error: detail.message, error_detail: detail },
        {
          status: error instanceof LedgerError ? (error.code === 'NOT_FOUND' ? 404 : 400) : 500,
          headers,
        },
      )
    }
  }
}
export function requestKey(request: Request) {
  return request.headers.get('idempotency-key') ?? 'app_' + randomUUID()
}
