'use client'

import { useEffect, useState } from 'react'
import { useStore } from '@/lib/store'
import { useLedgerRequest } from '@/lib/use-ledger-request'

export function useMemoDelete(id: string | undefined, onClose: () => void) {
  const request = useLedgerRequest()
  const { deleteMemo } = useStore()
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState('')

  useEffect(() => {
    setConfirmDelete(false)
    setDeleteError('')
  }, [id])

  async function handleDelete() {
    if (!id || deleting) return
    setDeleting(true)
    setDeleteError('')
    try {
      const res = await request(`/api/memos/${id}`, { method: 'DELETE' })
      const result = await res.json()
      if (!res.ok || result?.ok !== true) {
        setDeleteError(res.status === 404 ? '이미 삭제된 메모입니다. 목록을 새로고침해 주세요.' : '메모를 삭제하지 못했습니다. 다시 시도해 주세요.')
        return
      }
      deleteMemo(id)
      setConfirmDelete(false)
      onClose()
    } catch {
      setDeleteError('삭제 결과를 확인하지 못했습니다. 다시 시도해 주세요.')
    } finally {
      setDeleting(false)
    }
  }

  return {
    confirmDelete, deleting,
    openDelete: () => { setDeleteError(''); setConfirmDelete(true) },
    dialogProps: {
      open: confirmDelete,
      title: '이 메모를 삭제할까요?',
      description: deleteError || '삭제한 메모는 복구할 수 없어요.',
      confirmLabel: '삭제',
      loading: deleting,
      onConfirm: handleDelete,
      onClose: () => setConfirmDelete(false),
    },
  }
}
