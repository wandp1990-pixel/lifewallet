import type { ChangeEvent, FocusEvent } from 'react'

export const MAX_WON = 100_000_000_000_000

// 빈칸은 선택 금액의 기본값이다. 필수 금액의 최솟값은 각 폼에서 검증한다.
export function parseWonInput(raw: string, signed = false): number | null {
  if (raw === '') return 0
  const value = raw.trim()
  const digits = signed && value.startsWith('-') ? value.slice(1) : value
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(digits)) return null
  const amount = Number(value.replace(/,/g, ''))
  return Number.isSafeInteger(amount) && Math.abs(amount) <= MAX_WON ? amount || 0 : null
}

export function formatWonInput(raw: string, signed = false): string {
  const amount = parseWonInput(raw, signed)
  return raw === '' || amount === null ? raw : amount.toLocaleString('ko-KR')
}

// 포커스가 이동할 때 값을 바꾸면 전체 선택이 풀릴 수 있다.
// 첫 편집에서 기존 표시용 쉼표만 걷어내고 잘못 붙여넣은 값은 그대로 남긴다.
export function wonInputProps(value: string, setValue: (value: string) => void, signed = false) {
  return {
    value,
    onChange(event: ChangeEvent<HTMLInputElement>) {
      const raw = event.currentTarget.value
      const { inputType, data } = event.nativeEvent as InputEvent
      const editedGrouping = value.includes(',') && parseWonInput(value, signed) !== null &&
        (inputType?.startsWith('delete') || (data != null && !data.includes(',')))
      setValue(editedGrouping || parseWonInput(raw, signed) !== null ? raw.replace(/,/g, '') : raw)
    },
    onBlur: (event: FocusEvent<HTMLInputElement>) => setValue(formatWonInput(event.currentTarget.value, signed)),
  }
}
