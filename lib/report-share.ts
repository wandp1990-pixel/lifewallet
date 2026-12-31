import type { MonthlyReport } from './report'

function pick<T extends object, K extends keyof T>(row: T, ...keys: K[]) {
  return Object.fromEntries(keys.map(key => [key, row[key]])) as Pick<T, K>
}

// The analysis separates costs carried over from an earlier month. Only the words of the
// transaction tell ("전월 카드값", "11월 월세"), so read them here and share the answer.
function namesEarlierMonth(title: string, month: number) {
  if (/전월|(이전|지난|저번)\s*달/.test(title)) return true
  return [...title.matchAll(/(?<!\d)(0?[1-9]|1[0-2])\s*월/g)].some(match => {
    const monthsAgo = (month - Number(match[1]) + 12) % 12
    return monthsAgo >= 1 && monthsAgo <= 6
  })
}

// The report as it leaves the app, sent to Gemini or copied for another AI. It has no
// transaction or wish text and no internal ID. Every shared field is named, so a field
// added to MonthlyReport later stays inside until it is listed here.
export function shareableReport(report: MonthlyReport) {
  const { period, debtStrategy, savingsSummary, anomalies, essentialityBreakdown } = report
  return {
    period: pick(period, 'year', 'month', 'from', 'to', 'previousFrom', 'previousTo'),
    summary: pick(report.summary,
      'income', 'expense', 'loanRepayment', 'loanPrincipal', 'loanInterest', 'transferFees', 'outflow', 'balance',
      'savingsRate', 'incomeChangeRate', 'expenseChangeRate', 'income3mAvg', 'expense3mAvg', 'incomeVs3mRate',
      'expenseVs3mRate', 'totalAssets', 'totalDebt', 'netWorth', 'netWorthChange', 'pointInTimeUncertain'),
    categoryAnalysis: report.categoryAnalysis.map(row => pick(row,
      'name', 'amount', 'budget', 'hasBudget', 'budgetRate', 'share', 'count', 'overBudget', 'avg3m', 'vsAvg3mRate')),
    debtStrategy: {
      ...pick(debtStrategy, 'totalBalance', 'totalMonthlyPayment', 'paidThisMonth', 'interestThisMonth'),
      loans: debtStrategy.loans.map(loan => pick(loan,
        'name', 'balance', 'monthlyPayment', 'interestRate', 'endDate', 'paidThisMonth', 'interestThisMonth',
        'monthlyInterestEstimate', 'estimatedPayoffMonths', 'estimatedPayoffDate', 'totalInterestEstimate',
        'payoffStatus', 'paidOffThisMonth', 'priority')),
    },
    savingsSummary: {
      ...pick(savingsSummary, 'totalCurrent', 'totalTarget', 'totalRemaining', 'totalExcess', 'progress', 'avgMonthlySavings'),
      goals: savingsSummary.goals.map(goal => pick(goal,
        'name', 'currentAmount', 'targetAmount', 'targetDate', 'progress', 'remainingAmount', 'excessAmount',
        'monthlyPace', 'requiredMonthlySavings', 'status', 'paceRatio', 'simulationHint')),
    },
    healthMetrics: report.healthMetrics.map(metric => pick(metric, 'key', 'label', 'value', 'display', 'level', 'target')),
    nextMonthForecast: pick(report.nextMonthForecast,
      'year', 'month', 'recurringOutflow', 'loanPayments', 'budgetedExpense', 'plannedExpense', 'wishlistEvents', 'totalPlannedOutflow'),
    insights: { actions: report.insights.actions.map(action => pick(action, 'title', 'detail', 'metric')) },
    recommendations: report.recommendations.map(item => pick(item, 'severity', 'title', 'detail', 'metric')),
    cashflowTimeline: report.cashflowTimeline.map(day => pick(day, 'date', 'income', 'outflow', 'net', 'cumulative')),
    annualOutlook: report.annualOutlook.map(month => pick(month,
      'year', 'month', 'actualIncome', 'actualOutflow', 'budgetedExpense', 'loanPayments', 'expectedBalance')),
    anomalies: {
      largeExpenses: anomalies.largeExpenses.map(item => ({
        ...pick(item, 'detail', 'amount', 'date'),
        previousMonthLabel: namesEarlierMonth(item.title, period.month),
      })),
      newRecurring: anomalies.newRecurring.map(item => pick(item, 'detail', 'amount', 'metric')),
      missingRecurring: anomalies.missingRecurring.map(item => pick(item, 'detail', 'amount', 'metric')),
    },
    essentialityBreakdown: {
      ...pick(essentialityBreakdown, 'totalExpense', 'needsIncomeRatio', 'wantsIncomeRatio', 'savingsRate'),
      buckets: essentialityBreakdown.buckets.map(bucket => pick(bucket, 'key', 'label', 'amount', 'share')),
    },
    targetBalanceAlerts: report.targetBalanceAlerts.map(alert => pick(alert, 'name', 'balance', 'targetBalance', 'shortfall')),
  }
}
