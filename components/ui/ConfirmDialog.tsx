'use client'

import { useId, useLayoutEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Trash2, type LucideIcon } from 'lucide-react'

interface ConfirmDialogProps {
  open: boolean
  icon?: LucideIcon
  title: string
  description?: ReactNode
  confirmLabel?: string
  loadingLabel?: string
  cancelLabel?: string
  loading?: boolean
  confirmDisabled?: boolean
  onConfirm: () => void
  onClose: () => void
}

export default function ConfirmDialog({
  open,
  icon: Icon = Trash2,
  title,
  description,
  confirmLabel = '확인',
  loadingLabel = '삭제 중...',
  cancelLabel = '취소',
  loading = false,
  confirmDisabled = false,
  onConfirm,
  onClose,
}: ConfirmDialogProps) {
  const titleId = useId()
  const descriptionId = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)

  useLayoutEffect(() => {
    const modal = dialog.current
    if (!open || !modal) return
    const trigger = document.activeElement
    modal.showModal()
    return () => {
      modal.close()
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true })
    }
  }, [open])

  useLayoutEffect(() => {
    if (!open) return
    if (loading) dialog.current?.focus({ preventScroll: true })
    else {
      // Start on the safe action, including after a conflict updates the amounts.
      if (content.current) content.current.scrollTop = 0
      cancel.current?.focus({ preventScroll: true })
    }
  }, [open, loading])

  if (!open || typeof document === 'undefined') return null

  return createPortal(
    <dialog
      ref={dialog}
      className="tds-slide-up m-auto max-h-none w-[calc(100%-2rem)] max-w-sm rounded-2xl bg-[var(--color-surface)] shadow-[var(--shadow-e4)] backdrop:bg-[rgba(2,9,19,0.5)]"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      aria-busy={loading}
      onCancel={e => {
        e.preventDefault()
        if (!loading) onClose()
      }}
      onClose={e => {
        // A page can refuse Escape or Android Back only once per tap. After that the
        // browser closes the dialog itself, so keep it until the request has an answer.
        if (e.currentTarget.open) return
        if (loading) e.currentTarget.showModal()
        else onClose()
      }}
      onKeyDown={e => {
        // Escape belongs to the top dialog, not the sheet underneath it.
        if (e.key === 'Escape') e.stopPropagation()
        if (e.key !== 'Tab') return
        e.preventDefault()
        if (loading) return
        const items: HTMLElement[] = [...e.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled)')]
        const body = content.current
        if (body && body.scrollHeight > body.clientHeight) items.unshift(body)
        const index = items.indexOf(document.activeElement as HTMLElement)
        items[(index + (e.shiftKey ? -1 : 1) + items.length) % items.length]?.focus()
      }}
      onClick={e => {
        e.stopPropagation()
        if (e.target === e.currentTarget && !loading) onClose()
      }}
    >
      <div className="flex max-h-[calc(100dvh-2rem)] flex-col p-5">
        <div className="flex shrink-0 items-center gap-3">
          <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[var(--color-expense-subtle)]">
            <Icon aria-hidden size={19} className="text-[var(--color-expense)]" />
          </div>
          <h2 id={titleId} className="text-[16px] font-semibold leading-6 text-[var(--color-text)]">
            {title}
          </h2>
        </div>
        {description && (
          <div ref={content} id={descriptionId} tabIndex={-1}
            className="mt-3 min-h-0 overflow-y-auto overscroll-contain text-[14px] leading-5 wrap-anywhere text-[var(--color-text)]/80">
            {description}
          </div>
        )}
        <div className="mt-5 flex shrink-0 gap-3">
          <button
            ref={cancel}
            type="button"
            className="min-h-12 flex-1 rounded-xl border border-[var(--color-border)] text-[15px] font-medium text-[var(--color-text)] transition-colors hover:bg-[var(--color-surface-sub)] disabled:opacity-50"
            onClick={onClose}
            disabled={loading}
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            className="min-h-12 flex-1 rounded-xl bg-[var(--color-expense-strong)] text-[15px] font-semibold text-[var(--color-surface)] transition-opacity disabled:opacity-50"
            onClick={onConfirm}
            disabled={loading || confirmDisabled}
          >
            {loading ? loadingLabel : confirmLabel}
          </button>
        </div>
      </div>
    </dialog>,
    document.body
  )
}
