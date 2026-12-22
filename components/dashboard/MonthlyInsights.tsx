'use client'

import { CheckCircle2, AlertTriangle } from 'lucide-react'
import type { getBudgetSummary } from '@/lib/budget'

interface Props {
  income: number
  outflow: number
  prevIncome: number
  prevOutflow: number
  summary: ReturnType<typeof getBudgetSummary>
}

interface Insight {
  type: 'positive' | 'warning'
  message: string
}

export default function MonthlyInsights({
  income: totalIncome, outflow: totalOutflow, prevIncome: prevTotalIncome, prevOutflow: prevTotalOutflow, summary,
}: Props) {
  const insights: Insight[] = []
  const overBudgetCats = summary.rows.filter(row => row.over)
    .sort((a, b) => (b.spent - b.budget) - (a.spent - a.budget))

  for (const { cat } of overBudgetCats.slice(0, 2)) {
    insights.push({ type: 'warning', message: `${cat.name} 예산을 초과했어요!` })
  }
  if (insights.length >= 3) return <Render insights={insights} />

  // 2. 지출 변동
  if (prevTotalOutflow > 0 && totalOutflow > 0) {
    const diff = (totalOutflow - prevTotalOutflow) / prevTotalOutflow
    if (diff <= -0.2) insights.push({ type: 'positive', message: '지출이 지난달보다 크게 줄었어요!' })
    else if (diff >= 0.2) insights.push({ type: 'warning', message: '지출이 지난달보다 크게 늘었어요.' })
  }
  if (insights.length >= 3) return <Render insights={insights} />

  // 3. 수입 변동
  if (prevTotalIncome > 0 && totalIncome > 0) {
    const diff = (totalIncome - prevTotalIncome) / prevTotalIncome
    if (diff >= 0.2) insights.push({ type: 'positive', message: '이번 달 수입이 지난달보다 늘었어요!' })
    else if (diff <= -0.2) insights.push({ type: 'warning', message: '이번 달 수입이 지난달보다 줄었어요.' })
  }
  if (insights.length >= 3) return <Render insights={insights} />

  // 4. 저축 가능액 증가
  const savings = totalIncome - totalOutflow
  const prevSavings = prevTotalIncome - prevTotalOutflow
  if (savings > 0 && savings > prevSavings) {
    insights.push({ type: 'positive', message: '이번 달은 지난달보다 더 모을 수 있어요!' })
  }

  if (insights.length === 0) return null
  return <Render insights={insights} />
}

function Render({ insights }: { insights: { type: 'positive' | 'warning'; message: string }[] }) {
  return (
    <div className="bg-[var(--color-surface)] border border-[var(--color-border)] rounded-2xl p-4">
      <p className="text-sm font-semibold text-[var(--color-text)] mb-3">이번 달 소식</p>
      <div className="space-y-2">
        {insights.slice(0, 3).map((ins, i) => (
          <div
            key={i}
            className={`flex items-start gap-2 p-3 rounded-xl text-sm ${ins.type === 'positive' ? 'bg-[var(--color-income-subtle)] text-[var(--color-income-strong)]' : 'bg-[var(--color-warning-subtle)] text-[var(--color-warning-strong)]'}`}
          >
            {ins.type === 'positive'
              ? <CheckCircle2 size={16} className="shrink-0 mt-0.5" />
              : <AlertTriangle size={16} className="shrink-0 mt-0.5" />}
            <span>{ins.message}</span>
          </div>
        ))}
      </div>
    </div>
  )
}
