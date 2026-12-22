import { ownerApi } from '@/lib/ledger-api'
import { NextResponse } from 'next/server'
import { loadMonthlyReport } from './load-report'
import { queryPeriod } from './period'

export const dynamic = 'force-dynamic'

export const GET = ownerApi(async req => NextResponse.json(await loadMonthlyReport(queryPeriod(req, true))))
