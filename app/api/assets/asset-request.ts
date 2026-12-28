import { NextRequest, NextResponse } from 'next/server'
import db, { rowToAsset } from '@/lib/db'
import { fail } from '@/lib/ledger-errors'
import type { Asset } from '@/lib/types'

export async function readAssetInput(req: NextRequest) {
  const raw = await req.text()
  if (req.method === 'DELETE' && !raw) return {}
  let body
  try { body = JSON.parse(raw) } catch { fail('INVALID_INPUT', '자산 정보를 확인해주세요.') }
  if (!body || typeof body !== 'object' || Array.isArray(body))
    fail('INVALID_INPUT', '자산 정보를 확인해주세요.')
  return body as Record<string, unknown>
}

export async function assetResponse(result: Record<string, unknown>, status = 200) {
  const asset = result.asset as Asset
  if (!result.duplicate) return NextResponse.json(asset, { status })

  // 첫 응답이 유실된 사이에 새 거래가 반영됐을 수 있다.
  const row = (await db.execute({ sql: 'SELECT * FROM assets WHERE id=?', args: [asset.id] })).rows[0]
  if (!row) fail('NOT_FOUND', '저장한 자산이 삭제됐습니다. 자산 목록을 다시 확인해주세요.', {
    entity: 'assets', id: asset.id,
  })
  return NextResponse.json(rowToAsset(row), { status })
}
