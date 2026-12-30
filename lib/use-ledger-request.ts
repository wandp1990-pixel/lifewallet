'use client'
import { useState } from 'react'

// A timeout or a temporary rejection of a retry cannot tell us whether
// the original write committed. Preserve its key until a definitive response.
export function createLedgerRequest() {
  const defaultDraft = {}
  const drafts = new WeakMap<object, Map<string, string>>()
  return async function ledgerRequest(url: string, options: RequestInit = {}, draft: object = defaultDraft) {
    if (!options.method || options.method.toUpperCase() === 'GET') return fetch(url, options)
    const intent = JSON.stringify([url, options.method, options.body ?? null])
    let pending = drafts.get(draft)
    if (!pending) {
      pending = new Map()
      drafts.set(draft, pending)
    }
    const key = pending.get(intent) ?? crypto.randomUUID()
    pending.set(intent, key)
    const headers = new Headers(options.headers)
    headers.set('Idempotency-Key', key)
    const response = await fetch(url, { ...options, headers })
    if (response.status === 401 || response.status === 403) window.location.assign('/login')
    if (response.status < 500 && ![408, 425, 429].includes(response.status)) {
      if (response.ok) {
        const receipt = await response.clone().json()
        if (url === '/api/transactions' && options.method === 'POST' && !receipt?.id)
          throw new Error('거래 저장 결과를 확인할 수 없습니다.')
      }
      if (pending.get(intent) === key) pending.delete(intent)
    }
    return response
  }
}

export function useLedgerRequest() {
  const [request] = useState(createLedgerRequest)
  return request
}
