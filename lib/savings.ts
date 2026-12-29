import type { SavingsGoal } from './types'
import { formatAmount, todayStr } from './utils'

export function savingsProgress(current: number, target: number): number {
  if (target <= 0 || current <= 0) return 0
  return current >= target ? 100 : Math.min(99, Math.round((current / target) * 100))
}

type GoalAmounts = Pick<SavingsGoal, 'current_amount' | 'target_amount'>

export function savingsAmounts({ current_amount: current, target_amount: target }: GoalAmounts) {
  return {
    progress: savingsProgress(current, target),
    remainingAmount: Math.max(0, target - current),
    excessAmount: Math.max(0, current - target),
  }
}

export function savingsAmountLabel({ remainingAmount, excessAmount }: ReturnType<typeof savingsAmounts>) {
  if (excessAmount > 0) return `초과 ${formatAmount(excessAmount)}원`
  return remainingAmount > 0 ? `남은 금액 ${formatAmount(remainingAmount)}원` : '목표 달성'
}

// Money assigned to one goal cannot complete a different goal.
export function savingsTotals(goals: GoalAmounts[]) {
  let totalCurrent = 0, totalTarget = 0, totalRemaining = 0, totalExcess = 0
  for (const goal of goals) {
    const { remainingAmount, excessAmount } = savingsAmounts(goal)
    totalCurrent += goal.current_amount
    totalTarget += goal.target_amount
    totalRemaining += remainingAmount
    totalExcess += excessAmount
  }
  return {
    totalCurrent, totalTarget, totalRemaining, totalExcess,
    progress: savingsProgress(totalTarget - totalRemaining, totalTarget),
  }
}

export function savingsDayLabel(date: string, now = new Date()): string {
  const diff = (Date.parse(date) - Date.parse(todayStr(now))) / 86_400_000
  if (!Number.isInteger(diff)) return ''
  if (diff > 0) return `D-${diff}`
  if (diff === 0) return 'D-Day'
  return `${Math.abs(diff)}일 지남`
}
