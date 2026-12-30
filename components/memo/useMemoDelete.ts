'use client'

import { useEffect, useState } from 'react'
import { useStore } from '@/lib/store'
import { useLedgerRequest } from '@/lib/use-ledger-request'
import type { Memo } from '@/lib/types'

export function memoConflict(original: Memo | null | undefined, latest?: Memo) {
  if (!original) return ''
  if (!latest) return '다른 곳에서 삭제한 메모입니다.'
  if ((Object.keys(original) as (keyof Memo)[]).some(key => original[key] !== latest[key]))
    return '다른 곳에서 메모가 변경됐습니다. 최신 내용을 확인해 주세요.'
  return ''
}

export function useMemoDelete(memo: Memo | null | undefined, onClose: () => void) {
  const request = useLedgerRequest()
  const { memos, failedLoads, refreshMemos } = useStore()
  // Keep the version shown when the confirmation opened, even if detail refreshes.
  const [target, setTarget] = useState<Memo | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  const blocked = failedLoads.includes('memos') ? '메모를 불러오지 못했습니다. 창을 닫고 다시 시도해 주세요.'
    : memoConflict(target, target ? memos.find(m => m.id === target.id) : undefined)

  useEffect(() => {
    setTarget(null)
    setDeleteError('')
  }, [memo?.id])

  async function handleDelete() {
    if (!target || blocked || deleting) return
    setDeleting(true)
    setDeleteError('')
    try {
      const res = await request(`/api/memos/${encodeURIComponent(target.id)}`, {
        method: 'DELETE', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ previous: target }),
      })
      const result = await res.json()
      if (!res.ok || result?.ok !== true) {
        if (res.status === 404 || result?.error_detail?.code === 'CONFLICT') await refreshMemos()
        setDeleteError(res.status < 500 && typeof result?.error === 'string' ? result.error : '메모를 삭제하지 못했습니다. 다시 시도해 주세요.')
        return
      }
      await refreshMemos(true)
      setTarget(null)
      onClose()
    } catch {
      setDeleteError('삭제 결과를 확인하지 못했습니다. 다시 시도해 주세요.')
    } finally {
      setDeleting(false)
    }
  }

  return {
    confirmDelete: !!target, deleting,
    openDelete: () => { setDeleteError(''); setTarget(memo ?? null) },
    dialogProps: {
      open: !!target,
      title: '이 메모를 삭제할까요?',
      description: blocked || deleteError || '삭제한 메모는 복구할 수 없어요.',
      confirmLabel: '삭제',
      confirmDisabled: !!blocked,
      loading: deleting,
      onConfirm: handleDelete,
      onClose: () => setTarget(null),
    },
  }
}
