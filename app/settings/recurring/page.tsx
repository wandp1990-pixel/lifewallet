'use client'

import { useRef, useState } from 'react'
import useSWR from 'swr'
import { useLedgerRequest } from '@/lib/use-ledger-request'
import { fetcher } from '@/lib/fetcher'
import ConfirmDialog from '@/components/ui/ConfirmDialog'
import { Plus, Repeat } from 'lucide-react'
import SlideUpSheet from '@/components/ui/SlideUpSheet'
import ActionMenu from '@/components/ui/ActionMenu'
import { useStore } from '@/lib/store'
import { transactionFields } from '@/components/transaction/transactionFields'
import { isDebtAssetType, validateTransactionInput } from '@/lib/finance'
import { recurringAssetLabel } from '@/lib/recurring'
import { formatRecurringSchedule, formatAmount } from '@/lib/utils'
import { parseWonInput, wonInputProps } from '@/lib/won-input'
import type { RecurringTransaction, TransactionType } from '@/lib/types'

const TYPE_LABELS: Record<string, string> = {
  income: '수입',
  expense: '지출',
  transfer: '이체',
  loan_repayment: '대출상환',
}

const TYPE_COLORS: Record<string, string> = {
  income: 'text-[var(--color-income)]',
  expense: 'text-[var(--color-expense)]',
  transfer: 'text-[var(--color-text-sub)]',
  loan_repayment: 'text-[var(--color-expense)]',
}

const TYPE_SIGN: Record<string, string> = {
  income: '+',
  expense: '-',
  transfer: '',
  loan_repayment: '-',
}

function withSelectedCategories<T extends { id: string }>(base: T[], all: T[], selectedIds: string[]): T[] {
  const map = new Map(base.map(category => [category.id, category]))
  for (const id of selectedIds.filter(Boolean)) {
    const selected = all.find(category => category.id === id)
    if (selected && !map.has(id)) map.set(id, selected)
  }
  return Array.from(map.values())
}

interface FormState {
  type: TransactionType
  amountStr: string
  feeStr: string
  category_id: string
  asset_id: string
  from_asset_id: string
  to_asset_id: string
  content: string
  note: string
  day_of_month: string
}

const defaultForm = (): FormState => ({
  type: 'expense',
  amountStr: '',
  feeStr: '',
  category_id: '',
  asset_id: '',
  from_asset_id: '',
  to_asset_id: '',
  content: '',
  note: '',
  day_of_month: '1',
})

export default function RecurringPage() {
  const { assets, categories, recurringChanged } = useStore()
  const ledgerRequest = useLedgerRequest()
  const session = useRef({})
  const { data: list = [], isLoading: loading, error: loadError, mutate: reload } = useSWR<RecurringTransaction[]>('/api/recurring', fetcher)
  const [sheetOpen, setSheetOpen] = useState(false)
  const [editing, setEditing] = useState<RecurringTransaction | null>(null)
  const [form, setForm] = useState<FormState>(defaultForm())
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [editConflict, setEditConflict] = useState(false)
  const [menuOpen, setMenuOpen] = useState<RecurringTransaction | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<RecurringTransaction | null>(null)

  function openAdd() {
    session.current = {}
    setEditing(null)
    setForm(defaultForm())
    setSaveError('')
    setEditConflict(false)
    setSheetOpen(true)
  }

  function openEdit(r: RecurringTransaction) {
    session.current = {}
    setEditing(r)
    setForm({
      type: r.type,
      amountStr: r.amount > 0 ? r.amount.toLocaleString('ko-KR') : '',
      feeStr: r.fee > 0 ? r.fee.toLocaleString('ko-KR') : '',
      category_id: r.category_id,
      asset_id: r.asset_id,
      from_asset_id: r.from_asset_id,
      to_asset_id: r.to_asset_id,
      content: r.content,
      note: r.note,
      day_of_month: String(r.day_of_month),
    })
    setMenuOpen(null)
    setSaveError('')
    setEditConflict(false)
    setSheetOpen(true)
  }

  // Keep the revision the user saw, even when the list refreshes behind an open dialog.
  async function saveRecurring(original: RecurringTransaction | null, body?: Partial<RecurringTransaction>) {
    if (saving || (sheetOpen && editConflict)) return
    const id = original?.id
    const method = body ? (id ? 'PATCH' : 'POST') : 'DELETE'
    setMenuOpen(null)
    setSaving(true)
    setSaveError('')
    try {
      const res = await ledgerRequest(id ? `/api/recurring/${encodeURIComponent(id)}` : '/api/recurring', {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(original ? { ...body, revision: original.revision } : body),
      }, session.current)
      const result = await res.json()
      if (!res.ok) {
        if (original && (res.status === 404 || result?.error_detail?.code === 'CONFLICT')) {
          setSaveError(res.status === 404
            ? '해당 반복 거래가 삭제되었습니다. 목록을 확인해 주세요.'
            : '다른 곳에서 반복 거래를 변경했습니다. 최신 내용을 확인한 뒤 다시 시도해 주세요.')
          // Retain unsaved edits, but a delete requires a new confirmation on the updated row.
          setEditConflict(sheetOpen)
          setDeleteTarget(null)
          await reload()
        } else {
          setSaveError(res.status < 500 && typeof result?.error === 'string'
            ? result.error : '반복 거래 변경을 확인하지 못했습니다. 다시 시도해 주세요.')
        }
        return
      }
      if (method === 'DELETE' ? result?.ok !== true : !result?.id || (id && result.id !== id)) {
        throw new Error()
      }
      setSheetOpen(false)
      setDeleteTarget(null)
      recurringChanged()
    } catch {
      setSaveError('변경 결과를 확인하지 못했습니다. 같은 내용으로 다시 시도해 주세요.')
    } finally {
      setSaving(false)
    }
  }

  function handleSave() {
    if (!isValid || !fields) return
    return saveRecurring(editing, { ...fields, content: form.content, note: form.note, day_of_month: Number(form.day_of_month) })
  }

  const latestEdit = editConflict && editing && !loadError && Array.isArray(list)
    ? list.find(r => r.id === editing.id && r.revision !== editing.revision)
    : undefined

  const needsAsset = form.type === 'income' || form.type === 'expense'
  const needsFromTo = form.type === 'transfer' || form.type === 'loan_repayment'
  const visibleCategories = withSelectedCategories(
    categories.filter(c => c.type === (form.type === 'income' ? 'income' : 'expense') && c.visible),
    categories,
    [form.category_id]
  )
  const selectableAssets = assets
  const loanAssets = selectableAssets.filter(a => a.group_type === 'loan')
  const repaymentFromAssets = selectableAssets.filter(a => !isDebtAssetType(a.group_type))
  const fromAssets = form.type === 'loan_repayment' ? repaymentFromAssets : selectableAssets
  const toAssets = form.type === 'loan_repayment'
    ? loanAssets.filter(a => a.id !== form.from_asset_id)
    : selectableAssets.filter(a => a.id !== form.from_asset_id)

  const amount = parseWonInput(form.amountStr)
  const fee = parseWonInput(form.feeStr)
  const fields = amount === null || fee === null ? null : transactionFields({ ...form, amount, fee })
  const validDay = /^(?:0?[1-9]|[12][0-9]|3[01])$/.test(form.day_of_month)
  const isValid = validDay && form.content.trim() !== '' && fields !== null &&
    validateTransactionInput(fields, assets, categories, needsAsset ? [form.category_id] : []) === null

  return (
    <>
      <div inert={sheetOpen || !!deleteTarget} className="flex flex-col min-h-full">
        <div className="sticky top-0 z-10 bg-[var(--color-surface)] border-b border-[var(--color-border)] px-4 py-3 flex flex-wrap items-center justify-between">
          <h1 className="text-[17px] font-bold text-[var(--color-text)]">반복 거래</h1>
          <button
            disabled={saving || loading || !!loadError}
            onClick={openAdd}
            className="flex h-11 items-center gap-1 rounded-lg bg-[var(--color-primary)] px-4 text-sm font-semibold text-white"
          >
            <Plus size={16} />
            추가
          </button>
          {!sheetOpen && !deleteTarget && saveError && (
            <p role="alert" className="mt-2 w-full text-sm text-[var(--color-expense)]">{saveError}</p>
          )}
        </div>

        <div className="p-4 space-y-3">
          {loadError || !Array.isArray(list) ? (
            <div role="alert" className="py-16 text-center text-sm text-[var(--color-text-sub)]">
              반복 거래를 불러오지 못했습니다.
              <button className="ml-2 underline" onClick={() => void reload()}>다시 시도</button>
            </div>
          ) : loading ? (
            <div className="flex items-center justify-center py-16 text-[var(--color-text-sub)]">
              <p className="text-sm">불러오는 중…</p>
            </div>
          ) : list.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 text-[var(--color-text-sub)]">
              <Repeat size={32} className="mb-3 opacity-30" />
              <p className="text-sm mb-1">반복 거래가 없습니다</p>
              <p className="text-xs">매월 반복되는 거래를 등록해보세요</p>
            </div>
          ) : (
            <div inert={saving} className="bg-[var(--color-surface-sub)] rounded-2xl overflow-hidden">
              {list.map((r, i) => (
                <div
                  key={r.id}
                  className={`relative flex items-center px-4 py-3.5 hover:bg-[var(--color-surface)] transition-colors ${i < list.length - 1 ? 'border-b border-[var(--color-border)]' : ''}`}
                >
                  <div className={`flex-1 min-w-0 ${!r.enabled ? 'opacity-50' : ''}`}>
                    <div className="flex items-center gap-2 mb-0.5">
                      <span className="text-[13px] px-1.5 py-0.5 rounded bg-[var(--color-border)] text-[var(--color-text-sub)]">
                        {TYPE_LABELS[r.type]}
                      </span>
                      <span className="text-[14px] font-medium text-[var(--color-text)] truncate">{r.content}</span>
                    </div>
                    <p className="break-words text-[12px] text-[var(--color-text-sub)]">
                      {formatRecurringSchedule(r, false)} · {recurringAssetLabel(r, assets)}
                    </p>
                  </div>
                  <span className={`text-[15px] font-semibold mr-2 tabular-nums ${TYPE_COLORS[r.type]} ${!r.enabled ? 'opacity-50' : ''}`}>
                    {TYPE_SIGN[r.type]}{formatAmount(r.amount)}원
                  </span>
                  <ActionMenu
                    label={`${r.content} 반복 거래 메뉴`}
                    open={menuOpen?.id === r.id && menuOpen.revision === r.revision}
                    onOpenChange={open => setMenuOpen(open ? r : null)}
                    items={[
                      { label: '수정', onSelect: () => openEdit(r) },
                      { label: r.enabled ? '비활성화' : '활성화', onSelect: () => { void saveRecurring(r, { enabled: !r.enabled }) } },
                      { label: '삭제', danger: true, onSelect: () => { setSaveError(''); setDeleteTarget(r) } },
                    ]}
                  />
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* 추가/수정 폼 시트 */}
      <SlideUpSheet open={sheetOpen} onClose={() => { if (!saving) { setSheetOpen(false); setSaveError('') } }} title={editing ? '반복 거래 수정' : '반복 거래 추가'}>
        <fieldset disabled={saving} className="flex min-w-0 flex-col gap-4 pb-safe">
          {/* 거래 타입 */}
          <div className="grid grid-cols-4 gap-1">
            {(['expense', 'income', 'transfer', 'loan_repayment'] as TransactionType[]).map(t => (
              <button
                key={t}
                onClick={() => setForm(f => f.type === t ? f : ({ ...f, type: t, category_id: '', asset_id: '', from_asset_id: '', to_asset_id: '', feeStr: '' }))}
                className={`py-2 rounded-xl text-[13px] font-medium transition-colors ${form.type === t ? 'bg-[var(--color-primary)] text-white' : 'bg-[var(--color-surface-sub)] text-[var(--color-text-sub)]'}`}
              >
                {TYPE_LABELS[t]}
              </button>
            ))}
          </div>

          {/* 금액 */}
          <div>
            <p className="text-[12px] text-[var(--color-text-sub)] mb-1.5">금액</p>
            <div className="tds-field flex items-center gap-2 !py-0 focus-within:border-[var(--color-primary)]">
              <input
                type="text"
                inputMode="numeric"
                aria-invalid={amount === null || (form.amountStr !== '' && amount === 0)}
                {...wonInputProps(form.amountStr, amountStr => setForm(f => ({ ...f, amountStr })))}
                placeholder="0"
                className="flex-1 min-w-0 border-0 bg-transparent outline-none text-right !text-[18px] font-bold py-[13px] placeholder:text-[var(--color-text-placeholder)]"
              />
              <span className="shrink-0 text-[var(--color-text-sub)] text-sm">원</span>
            </div>
            {form.amountStr !== '' && (amount === null || amount === 0) && (
              <p role="alert" className="text-sm text-[var(--color-expense)]">금액은 1원 이상의 정수로 입력해 주세요.</p>
            )}
          </div>

          {/* 내용 */}
          <div>
            <p className="text-[12px] text-[var(--color-text-sub)] mb-1.5">내용</p>
            <input
              type="text"
              value={form.content}
              onChange={e => setForm(f => ({ ...f, content: e.target.value }))}
              placeholder="반복 거래 내용"
              className="tds-field"
            />
          </div>

          {/* 매월 몇 일 */}
          <div>
            <p className="text-[12px] text-[var(--color-text-sub)] mb-1.5">적용일 (매월)</p>
            <div className="tds-field flex items-center gap-2 !py-0 focus-within:border-[var(--color-primary)]">
              <input
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                aria-invalid={!validDay}
                value={form.day_of_month}
                onChange={e => {
                  const day = e.currentTarget.value
                  setForm(f => ({ ...f, day_of_month: day }))
                }}
                className="flex-1 min-w-0 border-0 bg-transparent outline-none text-right !text-[16px] py-[13px] placeholder:text-[var(--color-text-placeholder)]"
              />
              <span className="shrink-0 text-[var(--color-text-sub)] text-sm">일</span>
            </div>
            {!validDay && <p role="alert" className="text-sm text-[var(--color-expense)]">적용일을 1일부터 31일 사이로 입력해 주세요.</p>}
          </div>

          {/* 자산 (income/expense) */}
          {needsAsset && (
            <div>
              <p className="text-[12px] text-[var(--color-text-sub)] mb-1.5">자산</p>
              <select
                value={form.asset_id}
                onChange={e => setForm(f => ({ ...f, asset_id: e.target.value }))}
                className="tds-field"
              >
                <option value="">자산 선택</option>
                {selectableAssets.map(a => (
                  <option key={a.id} value={a.id}>{a.name}</option>
                ))}
              </select>
            </div>
          )}

          {/* from/to 자산 (transfer/loan_repayment) */}
          {needsFromTo && (
            <>
              <div>
                <p className="text-[12px] text-[var(--color-text-sub)] mb-1.5">출금 자산</p>
                <select
                  value={form.from_asset_id}
                  onChange={e => setForm(f => ({ ...f, from_asset_id: e.target.value }))}
                  className="tds-field"
                >
                  <option value="">자산 선택</option>
                  {fromAssets.map(a => (
                    <option key={a.id} value={a.id}>{a.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <p className="text-[12px] text-[var(--color-text-sub)] mb-1.5">{form.type === 'loan_repayment' ? '대출 계좌' : '입금 자산'}</p>
                <select
                  value={form.to_asset_id}
                  onChange={e => setForm(f => ({ ...f, to_asset_id: e.target.value }))}
                  className="tds-field"
                >
                  <option value="">자산 선택</option>
                  {toAssets.map(a => (
                    <option key={a.id} value={a.id}>{a.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <p className="text-[12px] text-[var(--color-text-sub)] mb-1.5">{form.type === 'loan_repayment' ? '이자 금액' : '수수료'} (선택)</p>
                <div className="tds-field flex items-center gap-2 !py-0 focus-within:border-[var(--color-primary)]">
                  <input
                    type="text"
                    inputMode="numeric"
                    aria-label={form.type === 'loan_repayment' ? '이자' : '수수료'}
                    aria-invalid={fee === null}
                    {...wonInputProps(form.feeStr, feeStr => setForm(f => ({ ...f, feeStr })))}
                    placeholder="0"
                    className="flex-1 min-w-0 border-0 bg-transparent outline-none text-right !text-[16px] py-[13px] placeholder:text-[var(--color-text-placeholder)]"
                  />
                  <span className="shrink-0 text-[var(--color-text-sub)] text-sm">원</span>
                </div>
                {fee === null && (
                  <p role="alert" className="text-sm text-[var(--color-expense)]">
                    {form.type === 'loan_repayment' ? '이자는' : '수수료는'} 0원 이상의 정수로 입력해 주세요.
                  </p>
                )}
              </div>
            </>
          )}

          {/* 분류 (income/expense) */}
          {needsAsset && visibleCategories.length > 0 && (
            <div>
              <p className="text-[12px] text-[var(--color-text-sub)] mb-1.5">분류</p>
              <select
                value={form.category_id}
                onChange={e => {
                  const cat = categories.find(c => c.id === e.target.value)
                  setForm(f => ({ ...f, category_id: e.target.value, asset_id: cat?.default_asset_id || f.asset_id }))
                }}
                className="tds-field"
              >
                <option value="">분류 선택</option>
                {visibleCategories.map(c => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
          )}

          {/* 메모 */}
          <div>
            <p className="text-[12px] text-[var(--color-text-sub)] mb-1.5">메모 (선택)</p>
            <input
              type="text"
              value={form.note}
              onChange={e => setForm(f => ({ ...f, note: e.target.value }))}
              placeholder=""
              className="tds-field"
            />
          </div>

          {saveError && <p role="alert" className="text-sm text-[var(--color-expense)]">{saveError}</p>}
          {editConflict && !saving && (
            <button
              type="button"
              onClick={() => {
                if (latestEdit) openEdit(latestEdit)
                else { setSheetOpen(false); setSaveError('') }
              }}
              className="h-11 text-sm font-semibold text-[var(--color-primary)]"
            >
              {latestEdit ? '입력한 변경 사항을 버리고 최신 내용 열기' : '닫고 목록 확인하기'}
            </button>
          )}
          <button
            onClick={handleSave}
            disabled={saving || editConflict || !isValid}
            className="w-full h-14 rounded-2xl bg-[var(--color-primary)] text-white text-[16px] font-semibold disabled:opacity-40 transition-opacity"
          >
            {saving ? '저장 중…' : '저장'}
          </button>
        </fieldset>
      </SlideUpSheet>

      <ConfirmDialog
        open={!!deleteTarget}
        title="반복 거래를 삭제할까요?"
        description={saveError
          ? <span role="alert" className="text-[var(--color-expense)]">{saveError}</span>
          : `“${deleteTarget?.content}” 템플릿이 삭제됩니다.`}
        confirmLabel="삭제"
        loading={saving}
        onClose={() => { setDeleteTarget(null); setSaveError('') }}
        onConfirm={() => { if (deleteTarget) void saveRecurring(deleteTarget) }}
      />
    </>
  )
}
