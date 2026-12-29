'use client'
import { useRef } from 'react'

// Keep a request ID through network/5xx failures, but give a successful new
// user action a new ID even if its amount and description happen to match.
export function useLedgerRequest() {
  const pending = useRef(new Map<string, { key: string; draft?: object }>())
  return async function ledgerRequest(url: string, options: RequestInit = {}, draft?: object) {
    if (!options.method || options.method.toUpperCase() === 'GET') return fetch(url, options)
    const intent = JSON.stringify([url, options.method, options.body ?? null])
    let entry = pending.current.get(intent)
    if (!entry || entry.draft !== draft) {
      entry = { key: crypto.randomUUID(), draft }
      pending.current.set(intent, entry)
    }
    const headers = new Headers(options.headers)
    headers.set('Idempotency-Key', entry.key)
    const response = await fetch(url, { ...options, headers })
    if (response.status === 401 || response.status === 403) window.location.assign('/login')
    if (response.status < 500) {
      if (response.ok) await response.clone().json()
      if (pending.current.get(intent) === entry) pending.current.delete(intent)
    }
    return response
  }
}
