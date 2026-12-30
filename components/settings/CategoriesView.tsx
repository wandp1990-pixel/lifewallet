'use client'

import { useState } from 'react'
import { useLedgerRequest } from '@/lib/use-ledger-request'
import { categorySnapshot, categoryValues } from '@/lib/category-settings'
import ConfirmDialog from '@/components/ui/ConfirmDialog'
import { ChevronUp, ChevronDown, Plus } from 'lucide-react'
import { useStore } from '@/lib/store'
import type { Category, Essentiality } from '@/lib/types'
import SlideUpSheet from '@/components/ui/SlideUpSheet'
import CatIcon from '@/components/ui/CatIcon'
import CategoryForm from './CategoryForm'

type CategoryType = 'income' | 'expense' | 'asset'
type LocalCategory = Category & { _isNew?: boolean }

interface CategoriesViewProps {
  type: CategoryType
}

export default function CategoriesView({ type }: CategoriesViewProps) {
  const ledgerRequest = useLedgerRequest()
  const { categories, ready, failedLoads, categoriesChanged, refreshBudgets } = useStore()
  const [draft, setDraft] = useState<{
    original: Category[]
    items: LocalCategory[]
    deletedIds: string[]
  } | null>(null)
  const [modal, setModal] = useState<{
    original: Category[]
    editing?: LocalCategory
    deleting?: LocalCategory
  } | null>(null)
  const { editing, deleting } = modal ?? {}
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  // Keep the same baseline through background store refreshes, even while the first form is open.
  const original = draft?.original ?? modal?.original ?? categories.filter(c => c.type === type).sort((a, b) => a.order - b.order)
  const localItems: LocalCategory[] = draft?.items ?? original
  const deletedIds = draft?.deletedIds ?? []

  function change(items: LocalCategory[], removed = deletedIds) {
    setError('')
    setDraft({ original, items, deletedIds: removed })
  }

  function openAdd() {
    setModal({ original })
  }

  function openEdit(cat: LocalCategory) {
    setModal({ original, editing: cat })
  }

  function handleSubmit(values: { name: string; icon: string; essentiality: Essentiality; budget_excluded: boolean; default_asset_id: string }) {
    if (editing) {
      change(localItems.map(item => item.id === editing.id ? { ...item, ...values } : item))
    } else {
      change([...localItems, {
        ...values, id: crypto.randomUUID(), type, order: localItems.length,
        visible: true, is_system: false, _isNew: true,
      }])
    }
    setModal(null)
  }

  function handleDelete(cat: LocalCategory) {
    change(localItems.filter(i => i.id !== cat.id), cat._isNew ? deletedIds : [...deletedIds, cat.id])
    setModal(null)
  }

  function move(index: number, direction: -1 | 1) {
    const target = index + direction
    if (target < 0 || target >= localItems.length) return
    const next = [...localItems]
    ;[next[index], next[target]] = [next[target], next[index]]
    change(next)
  }

  async function handleSave() {
    if (saving || !draft) return
    setSaving(true)
    setError('')
    try {
      const res = await ledgerRequest('/api/categories', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type,
          previous: categorySnapshot(original),
          items: localItems.map(item => ({ id: item._isNew ? null : item.id, ...categoryValues(item) })),
          deletedIds,
        }),
      })
      const result = await res.json()
      if (!res.ok || !Array.isArray(result)) {
        if (result?.error_detail?.code === 'CONFLICT') await refreshBudgets()
        setError(res.status < 500 && typeof result?.error === 'string'
          ? result.error : '저장 결과를 확인하지 못했습니다. 다시 시도해주세요.')
        return
      }
      await categoriesChanged(deletedIds.length > 0)
      setDraft(null)
    } catch {
      setError('저장 결과를 확인하지 못했습니다. 변경 내용을 유지한 채 다시 시도해주세요.')
    } finally {
      setSaving(false)
    }
  }

  if (!draft && !modal && failedLoads.includes('categories')) return null

  const title =
    type === 'income' ? '수입 카테고리' :
    type === 'expense' ? '지출 카테고리' : '자산 카테고리'

  const emptyMsg =
    type === 'asset'
      ? '자산 그룹 이름을 추가하면 자산 등록 시 선택할 수 있어요'
      : `${type === 'income' ? '수입' : '지출'} 카테고리를 추가하면 거래에서 분류할 수 있어요`

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold text-[var(--color-text)]">{title}</h1>
        <button
          type="button"
          onClick={openAdd}
          disabled={!ready || saving}
          className="flex h-11 items-center gap-1 rounded-xl bg-[var(--color-primary)] px-4 text-sm font-semibold text-white hover:bg-[var(--color-primary-hover)] transition-colors"
        >
          <Plus size={16} strokeWidth={2.5} />
          카테고리 추가
        </button>
      </div>

      {!ready && (
        <p className="text-sm text-[var(--color-text-sub)]">불러오는 중…</p>
      )}

      {ready && localItems.length === 0 && (
        <div className="rounded-xl bg-[var(--color-surface)] border border-[var(--color-border)] p-6 text-center">
          <p className="text-sm text-[var(--color-text-body)] mb-3">{emptyMsg}</p>
          <button
            type="button"
            onClick={openAdd}
            disabled={!ready || saving}
            className="h-11 px-4 rounded-xl border border-[var(--color-primary)] text-[var(--color-primary)] text-sm font-semibold hover:bg-[var(--color-primary-subtle)] transition-colors"
          >
            카테고리 추가
          </button>
        </div>
      )}

      {ready && localItems.length > 0 && (
        <ul className="rounded-xl bg-[var(--color-surface)] border border-[var(--color-border)] overflow-hidden">
          {localItems.map((cat, index) => (
            <li
              key={cat.id}
              className="flex items-center gap-2 px-3 py-2 border-b border-[var(--color-border)] last:border-b-0"
            >
              <div className="flex flex-col">
                <button
                  type="button"
                  onClick={() => move(index, -1)}
                  disabled={saving || index === 0}
                  className="w-7 h-6 flex items-center justify-center text-[var(--color-text-sub)] disabled:opacity-30 hover:text-[var(--color-text)]"
                  aria-label="위로"
                >
                  <ChevronUp size={16} />
                </button>
                <button
                  type="button"
                  onClick={() => move(index, 1)}
                  disabled={saving || index === localItems.length - 1}
                  className="w-7 h-6 flex items-center justify-center text-[var(--color-text-sub)] disabled:opacity-30 hover:text-[var(--color-text)]"
                  aria-label="아래로"
                >
                  <ChevronDown size={16} />
                </button>
              </div>
              <button
                type="button"
                onClick={() => openEdit(cat)}
                disabled={saving}
                className="min-w-0 flex-1 flex items-center gap-2 py-2 text-left"
              >
                <CatIcon icon={cat.icon || 'box'} id={cat.id} size={36} />
                <span className="text-[15px] text-[var(--color-text)] truncate">{cat.name}</span>
              </button>
              <button
                type="button"
                onClick={() => cat._isNew ? handleDelete(cat) : setModal({ original, deleting: cat })}
                disabled={saving}
                className="text-sm px-2 py-1 text-[var(--color-expense)] hover:opacity-80"
              >
                삭제
              </button>
            </li>
          ))}
        </ul>
      )}

      {error && <p role="alert" className="text-sm text-[var(--color-expense)]">{error}</p>}
      {draft && (
        <button
          type="button"
          onClick={handleSave}
          disabled={saving}
          className="w-full h-12 rounded-xl bg-[var(--color-primary)] text-white text-base font-semibold disabled:opacity-50 hover:bg-[var(--color-primary-hover)] transition-colors"
        >
          {saving ? '저장 중…' : '저장하기'}
        </button>
      )}

      <ConfirmDialog
        open={!!deleting}
        title={`‘${deleting?.name}’ 카테고리를 삭제할까요?`}
        description="저장하기를 누르면 연결된 거래와 반복 거래는 미분류로 변경됩니다."
        confirmLabel="삭제"
        onConfirm={() => deleting && handleDelete(deleting)}
        onClose={() => setModal(null)}
      />

      <SlideUpSheet
        open={!!modal && !deleting}
        onClose={() => setModal(null)}
        title={editing ? '카테고리 수정' : '카테고리 추가'}
      >
        <CategoryForm
          initial={editing && categoryValues(editing)}
          onSubmit={handleSubmit}
          submitLabel={editing ? '수정' : '추가'}
          showEssentiality={type === 'expense'}
          showDefaultAsset={type !== 'asset'}
        />
      </SlideUpSheet>
    </div>
  )
}
