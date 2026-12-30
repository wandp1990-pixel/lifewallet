'use client'

import { useState } from 'react'
import { useLedgerRequest } from '@/lib/use-ledger-request'
import { useStore } from '@/lib/store'
import type { WishlistItem } from '@/lib/types'

type Fields = Partial<Omit<WishlistItem, 'id' | 'created_at' | 'revision'>>

export function useWishlistMutation() {
  const request = useLedgerRequest()
  const { refreshWishlist, failedLoads, wishlist } = useStore()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  async function save(method: 'POST' | 'PATCH' | 'DELETE', original?: WishlistItem | null, fields?: Fields) {
    if (saving || (method !== 'POST' && !original)) return false
    if (failedLoads.includes('wishlist') || (original &&
        !wishlist.some(row => row.id === original.id && row.revision === original.revision))) {
      setError('위시리스트의 최신 상태를 확인하고 다시 시도해주세요.')
      return false
    }
    setSaving(true)
    setError('')
    const id = original?.id
    try {
      const response = await request(id ? `/api/wishlist/${encodeURIComponent(id)}` : '/api/wishlist', {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...fields, revision: original?.revision }),
      })
      const result = await response.json()
      const valid = method === 'DELETE' ? result?.ok === true : result?.id && (!id || result.id === id)
      if (!response.ok || !valid) {
        if (response.status === 404 || result?.error_detail?.code === 'CONFLICT') await refreshWishlist()
        setError(response.status < 500 && typeof result?.error === 'string' ? result.error : '처리 결과를 확인하지 못했습니다. 다시 시도해주세요.')
        return false
      }
      // A delayed response may describe an earlier purchase or an item since deleted.
      await refreshWishlist({ notify: true })
      return true
    } catch {
      setError('처리 결과를 확인하지 못했습니다. 다시 시도해주세요.')
      return false
    } finally {
      setSaving(false)
    }
  }
  return { save, saving, error, setError }
}
