'use client'

import { useEffect, useState } from 'react'
import { getCurrentDisplayMonth, getMonthStartDay, MONTH_START_KEY } from './monthStart'

// All three views follow the current fiscal month when another tab changes
// the cutoff, but keep an explicitly selected historical month in view.
export function useLedgerMonth() {
  const now = new Date()
  const [year, setYear] = useState(now.getFullYear())
  const [month, setMonth] = useState(now.getMonth() + 1)
  const [monthStartDay, setMonthStartDay] = useState<number | null>(null)
  // 월별 탭 전용: 연도 단위 탐색 + 연간 거래 데이터
  const [yearlyYear, setYearlyYear] = useState(now.getFullYear())

  useEffect(() => {
    const startDay = getMonthStartDay()
    const displayMonth = getCurrentDisplayMonth(startDay)
    setMonthStartDay(startDay)
    setYear(displayMonth.year)
    setMonth(displayMonth.month)
    setYearlyYear(displayMonth.year)
  }, [])

  useEffect(() => {
    function onStorage(event: StorageEvent) {
      if (event.key !== MONTH_START_KEY && event.key !== null) return
      if (monthStartDay === null) return
      const day = getMonthStartDay()
      if (day === monthStartDay) return
      const previous = getCurrentDisplayMonth(monthStartDay)
      if (year === previous.year && month === previous.month) {
        const current = getCurrentDisplayMonth(day)
        setYear(current.year)
        setMonth(current.month)
        if (yearlyYear === previous.year) setYearlyYear(current.year)
      }
      setMonthStartDay(day)
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [monthStartDay, year, month, yearlyYear])

  return { year, month, monthStartDay, setYear, setMonth, yearlyYear, setYearlyYear }
}
