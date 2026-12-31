'use client'

import { useEffect, useLayoutEffect, useSyncExternalStore, type ReactNode } from 'react'
import { ledgerSession } from '@/lib/ledger-session'

// The store, the SWR cache and open forms live below this component, so unmounting
// them takes the personal data out of the page.
export default function LedgerSessionGate({ children }: { children: ReactNode }) {
  const ended = useSyncExternalStore(ledgerSession.subscribe, ledgerSession.hasEnded, () => false)
  useEffect(() => ledgerSession.watch(), [])
  useLayoutEffect(() => { if (ended) ledgerSession.reveal() }, [ended])
  if (!ended) return children

  return (
    <main className="flex h-dvh flex-col items-center justify-center gap-3 bg-[var(--color-surface)] text-sm text-[var(--color-text-sub)]">
      <p role="status">장부를 닫았습니다.</p>
      <a href="/login" className="inline-flex min-h-11 items-center font-semibold text-[var(--color-primary)]">
        로그인 화면으로 이동
      </a>
    </main>
  )
}
