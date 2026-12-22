import { ownerApi } from '@/lib/ledger-api'
import { sanitizeGeneratedReport, streamFinancialReport, validateGeneratedReport } from '@/lib/ai-report'
import { loadMonthlyReport } from '../../load-report'
import { reportPeriod } from '../../period'
import { storeAnalysis } from '../storage'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

export const POST = ownerApi(async req => {
  const period = reportPeriod(await req.json().catch(() => null))
  const report = await loadMonthlyReport(period)
  const structured = req.headers.get('Accept') === 'application/x-ndjson'
  const stream = streamFinancialReport(report, async text => {
    if (!validateGeneratedReport(text, report).ok || req.signal.aborted) return null
    return storeAnalysis(period.year, period.month, sanitizeGeneratedReport(text, report))
  }, req.signal, structured)

  return new Response(stream, {
    headers: {
      'Content-Type': structured ? 'application/x-ndjson' : 'text/plain; charset=utf-8',
      'X-Accel-Buffering': 'no',
    },
  })
})
