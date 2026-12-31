'use client'

import { SWRConfig } from 'swr'
import type { ReactNode } from 'react'

export default function SWRProvider({ children }: { children: ReactNode }) {
  return (
    // A cache of its own disappears with this component when the login ends.
    <SWRConfig value={{ provider: () => new Map(), revalidateOnFocus: false, dedupingInterval: 5000 }}>
      {children}
    </SWRConfig>
  )
}
