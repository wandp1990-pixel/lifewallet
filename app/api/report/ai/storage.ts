import db, { initDb } from '@/lib/db'
import type { AiReport } from '@/lib/types'
import { generateId } from '@/lib/utils'

export async function storeAnalysis(year: number, month: number, content: string): Promise<AiReport> {
  await initDb()
  const now = new Date().toISOString()
  const result = await db.execute({
    sql: `INSERT INTO ai_reports (id, year, month, content, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT(year, month) DO UPDATE SET content=excluded.content, updated_at=excluded.updated_at
          RETURNING *`,
    args: [generateId('aireport'), year, month, content, now, now],
  })
  return result.rows[0] as unknown as AiReport
}
