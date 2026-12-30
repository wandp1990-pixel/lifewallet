'use client'

import { useState } from 'react'
import { Pin, Trash2 } from 'lucide-react'
import { useStore } from '@/lib/store'
import { todayStr } from '@/lib/utils'
import { useLedgerRequest } from '@/lib/use-ledger-request'
import { memoConflict, useMemoDelete } from './useMemoDelete'
import { MEMO_COLORS } from '@/lib/memoColors'
import SlideUpSheet from '@/components/ui/SlideUpSheet'
import ConfirmDialog from '@/components/ui/ConfirmDialog'
import type { Memo } from '@/lib/types'

interface Props {
  open: boolean
  onClose: () => void
  editing?: Memo | null
  /** 새 메모의 기본 날짜 (현재 보고 있는 월의 오늘/1일 등). 미지정 시 오늘 */
  defaultDate?: string
}

export default function MemoForm({ open, ...props }: Props) {
  // A reopened editor is a new draft, even if its text matches a failed request.
  return open ? <MemoEditor key={props.editing?.id} {...props} /> : null
}

function MemoEditor({ onClose, editing: initial, defaultDate }: Omit<Props, 'open'>) {
  const { memos, failedLoads, refreshMemos } = useStore()
  const ledgerRequest = useLedgerRequest()
  const [editing, setEditing] = useState(initial)
  const { confirmDelete, deleting, openDelete, dialogProps } = useMemoDelete(editing, onClose)
  const [date, setDate] = useState(() => editing?.date || defaultDate || todayStr())
  const [hasDate, setHasDate] = useState(!editing || !!editing.date)
  const [title, setTitle] = useState(editing?.title ?? '')
  const [content, setContent] = useState(editing?.content ?? '')
  const [color, setColor] = useState(editing?.color ?? '')
  const [pinned, setPinned] = useState(editing?.pinned ?? false)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const missing = failedLoads.includes('memos')
  const latest = editing ? memos.find(m => m.id === editing.id) : undefined
  const conflict = memoConflict(editing, latest)
  const blocked = saving || deleting || confirmDelete || missing || !!conflict

  function reload() {
    if (!latest) return
    setEditing(latest)
    setSaveError('')
    setHasDate(!!latest.date)
    setDate(latest.date || todayStr())
    setTitle(latest.title)
    setContent(latest.content)
    setColor(latest.color)
    setPinned(latest.pinned)
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (blocked || (!title.trim() && !content.trim())) return
    setSaving(true)
    setSaveError('')
    try {
      const res = await ledgerRequest(editing ? `/api/memos/${encodeURIComponent(editing.id)}` : '/api/memos', {
        method: editing ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ previous: editing ?? undefined, date: hasDate ? date : '', title: title.trim(), content: content.trim(), color, pinned }),
      })
      const data = await res.json()
      if (!res.ok || !data?.id || (editing && data.id !== editing.id)) {
        if (res.status === 404 || data?.error_detail?.code === 'CONFLICT') await refreshMemos()
        setSaveError(res.status < 500 && typeof data?.error === 'string' ? data.error : '메모를 저장하지 못했습니다. 다시 시도해 주세요.')
        return
      }
      await refreshMemos(true)
      onClose()
    } catch {
      setSaveError('저장 결과를 확인하지 못했습니다. 입력을 유지한 채 다시 시도해 주세요.')
    } finally {
      setSaving(false)
    }
  }

  const inputCls = 'w-full border border-[var(--color-border)] rounded-xl px-4 py-3 text-[16px] text-[var(--color-text)] bg-[var(--color-surface)] focus:outline-none focus:border-[var(--color-primary)]'
  const labelCls = 'block text-sm font-medium text-[var(--color-text-sub)] mb-1'

  return (
    <>
      <SlideUpSheet
        open
        onClose={() => { if (!saving && !confirmDelete) onClose() }}
        title={editing ? '메모 수정' : '새 메모'}
        rightAction={
          <button
            type="button"
            disabled={saving || confirmDelete}
            onClick={() => setPinned(v => !v)}
            className={pinned ? 'text-[var(--color-primary)]' : 'text-[var(--color-text-sub)]'}
            aria-label="상단 고정"
            aria-pressed={pinned}
          >
            <Pin size={20} fill={pinned ? 'currentColor' : 'none'} />
          </button>
        }
      >
        <form onSubmit={handleSubmit}>
          <fieldset disabled={saving || confirmDelete} className="min-w-0 space-y-4">
            {/* 날짜 */}
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className={labelCls + ' mb-0'}>날짜</label>
                <label className="flex items-center gap-1.5 text-sm text-[var(--color-text-sub)]">
                  <input type="checkbox" checked={!hasDate} onChange={e => setHasDate(!e.target.checked)} />
                  날짜 없음
                </label>
              </div>
              <input
                className={inputCls + (hasDate ? '' : ' opacity-40')}
                type="date"
                value={date}
                onChange={e => setDate(e.target.value)}
                disabled={!hasDate}
                required={hasDate}
              />
            </div>

            {/* 제목 */}
            <div>
              <label className={labelCls}>제목</label>
              <input className={inputCls} value={title} onChange={e => setTitle(e.target.value)} placeholder="제목 (선택)" autoFocus />
            </div>

            {/* 내용 */}
            <div>
              <label className={labelCls}>내용</label>
              <textarea
                className={inputCls + ' resize-none'}
                rows={6}
                value={content}
                onChange={e => setContent(e.target.value)}
                placeholder="메모 내용 (선택)"
              />
            </div>

            {/* 색상 */}
            <div>
              <label className={labelCls}>색상</label>
              <div className="flex gap-2.5 flex-wrap">
                {MEMO_COLORS.map(c => {
                  const selected = color === c
                  return (
                    <button
                      key={c || 'none'}
                      type="button"
                      onClick={() => setColor(c)}
                      className="w-8 h-8 rounded-full flex-shrink-0 transition-transform active:scale-95"
                      style={{
                        background: c || 'var(--color-surface)',
                        border: selected ? '2.5px solid var(--color-primary)' : '1.5px solid var(--color-border)',
                      }}
                      aria-label={c ? `색상 ${c}` : '색 없음'}
                      aria-pressed={selected}
                    />
                  )
                })}
              </div>
            </div>

            {missing ? (
              <div role="alert" className="text-sm">
                메모를 불러오지 못했습니다. 입력은 유지됩니다.
                <button type="button" className="min-h-11 px-2 text-[var(--color-primary)]" onClick={() => void refreshMemos()}>다시 시도</button>
              </div>
            ) : conflict ? (
              <div role="alert" className="text-sm">
                <p>{conflict}</p>
                {latest && <>
                  <p>최신값을 불러오면 지금 입력한 내용이 바뀝니다.</p>
                  <button type="button" className="min-h-11 font-semibold text-[var(--color-primary)]" onClick={reload}>최신값 불러오기</button>
                </>}
              </div>
            ) : saveError && <p role="alert" className="text-sm text-[var(--color-expense)]">{saveError}</p>}
            <button
              type="submit"
              disabled={blocked || (!title.trim() && !content.trim())}
              className="w-full h-14 rounded-xl bg-[var(--color-primary)] text-white text-[16px] font-semibold disabled:opacity-50 mt-2"
            >
              {saving ? '저장 중…' : editing ? '수정 완료' : '저장'}
            </button>

            {editing && (
              <button
                type="button"
                onClick={openDelete}
                disabled={blocked}
                className="w-full h-12 rounded-xl border border-[var(--color-border)] text-[15px] font-medium text-[var(--color-expense)] flex items-center justify-center gap-1.5"
              >
                <Trash2 size={16} />
                메모 삭제
              </button>
            )}
          </fieldset>
        </form>
      </SlideUpSheet>

      <ConfirmDialog {...dialogProps} />
    </>
  )
}
