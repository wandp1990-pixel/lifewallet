'use client'

import { useTransactionDelete } from '@/components/transaction/useTransactionDelete'
import TransactionBalancePreview, { NewTransactionPreview } from './TransactionBalancePreview'
import { useTransactionEdit } from './useTransactionEdit'
import { useLedgerRequest } from '@/lib/use-ledger-request'
import { parseWonInput, wonInputProps } from '@/lib/won-input'

import { useState, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { ChevronLeft, Trash2 } from 'lucide-react'
import { transactionFields, validateFormTransaction } from '@/components/transaction/transactionFields'
import { isDebtAssetType } from '@/lib/finance'
import { useStore } from '@/lib/store'
import CatIcon from '@/components/ui/CatIcon'
import ConfirmDialog from '@/components/ui/ConfirmDialog'
import { todayStr } from '@/lib/utils'
import { getMonthStartDay } from '@/lib/monthStart'
import type { Transaction, WishlistItem } from '@/lib/types'

type TxType = 'expense' | 'income' | 'transfer' | 'loan_repayment'

interface FormState {
  type: TxType
  amount: string
  date: string
  assetId: string
  fromAssetId: string
  toAssetId: string
  fee: string
  categoryId: string
  content: string
  note: string
}

type Props =
  | { mode: 'new'; initial?: Partial<Transaction>; transactionId?: never; wishlistItem?: WishlistItem }
  | { mode: 'edit'; initial: Transaction; transactionId: string; wishlistItem?: never }

const TYPE_LABELS: Record<TxType, string> = {
  expense: '지출',
  income: '수입',
  transfer: '이체',
  loan_repayment: '대출상환',
}

const TYPES: TxType[] = ['income', 'expense', 'transfer', 'loan_repayment']

function fmtNum(n: number): string {
  return n > 0 ? n.toLocaleString('ko-KR') : ''
}

function withSelectedAssets<T extends { id: string }>(base: T[], all: T[], selectedIds: string[]): T[] {
  const map = new Map(base.map(asset => [asset.id, asset]))
  for (const id of selectedIds.filter(Boolean)) {
    const selected = all.find(asset => asset.id === id)
    if (selected && !map.has(id)) map.set(id, selected)
  }
  return Array.from(map.values())
}

function withSelectedCategories<T extends { id: string }>(base: T[], all: T[], selectedIds: string[]): T[] {
  const map = new Map(base.map(category => [category.id, category]))
  for (const id of selectedIds.filter(Boolean)) {
    const selected = all.find(category => category.id === id)
    if (selected && !map.has(id)) map.set(id, selected)
  }
  return Array.from(map.values())
}

function txToForm(tx: Partial<Transaction>): FormState {
  const rawType = tx.type
  const type: TxType =
    rawType === 'income' || rawType === 'transfer' || rawType === 'loan_repayment'
      ? rawType
      : 'expense'
  return {
    type,
    amount: fmtNum(tx.amount ?? 0),
    date: tx.date ?? todayStr(),
    assetId: tx.asset_id ?? '',
    fromAssetId: tx.from_asset_id ?? '',
    toAssetId: tx.to_asset_id ?? '',
    fee: fmtNum(tx.fee ?? 0),
    categoryId: tx.category_id ?? '',
    content: tx.content ?? '',
    note: tx.note ?? '',
  }
}

function purchaseWarning(original: WishlistItem, latest: WishlistItem | undefined, unavailable: boolean) {
  if (unavailable) return '위시리스트 또는 자산을 불러오지 못했습니다. 입력은 유지됩니다.'
  if (!latest) return '삭제된 위시리스트 항목입니다.'
  if (latest.is_done) return '이미 완료된 항목입니다. 기존 지출을 확인해주세요.'
  if (latest.revision !== original.revision) return '위시리스트 항목이 변경됐습니다. 기존 지출을 확인한 뒤 다시 열어주세요.'
  return ''
}

export default function TransactionForm({ mode, initial, transactionId, wishlistItem: purchase }: Props) {
  const ledgerRequest = useLedgerRequest()
  const session = useRef({})
  const router = useRouter()
  const { categories, assets, transactionsChanged, refreshWishlist, wishlist, failedLoads } = useStore()
  const [purchaseResult, setPurchaseResult] = useState('')
  const purchaseNotice = purchaseResult || (purchase && purchaseWarning(
    purchase, wishlist.find(item => item.id === purchase.id),
    failedLoads.includes('wishlist') || failedLoads.includes('assets'),
  ))

  const [form, setForm] = useState<FormState>(() => txToForm(initial ?? {}))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [suggestions, setSuggestions] = useState<string[]>([])
  const [showSuggestions, setShowSuggestions] = useState(false)
  const { openDelete, dialogProps } = useTransactionDelete(() => {
    transactionsChanged()
    router.back()
  })
  const busy = saving || dialogProps.open
  const contentRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    ledgerRequest('/api/transactions/suggestions')
      .then(r => r.json())
      .then(data => setSuggestions(Array.isArray(data) ? data : []))
      .catch(() => {})
  }, [])

  const filteredSuggestions = form.content.trim()
    ? suggestions.filter(s => s.toLowerCase().includes(form.content.toLowerCase()) && s !== form.content)
    : []

  const selectableAssets = assets
  const loanAssets = selectableAssets.filter(a => a.group_type === 'loan')
  const repaymentFromAssets = selectableAssets.filter(a => !isDebtAssetType(a.group_type))
  const singleAssetOptions = withSelectedAssets(selectableAssets, assets, [form.assetId])
  const currentCategories = withSelectedCategories(
    categories.filter(c => c.type === form.type && c.visible),
    categories,
    [form.categoryId]
  )
  const showSingleAsset = form.type === 'income' || form.type === 'expense'
  const showFromTo = form.type === 'transfer' || form.type === 'loan_repayment'
  const showCategory = form.type === 'income' || form.type === 'expense'

  function set<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm(f => ({ ...f, [key]: value }))
  }

  function handleTypeChange(type: TxType) {
    if (type === form.type) return
    setForm(f => ({ ...f, type, categoryId: '', fee: '' }))
    setError('')
  }

  const amount = parseWonInput(form.amount)
  const fee = showFromTo ? parseWonInput(form.fee) : 0
  const fields = amount === null || fee === null ? null : transactionFields({
    type: form.type,
    amount,
    category_id: form.categoryId,
    asset_id: form.assetId,
    from_asset_id: form.fromAssetId,
    to_asset_id: form.toAssetId,
    fee,
  })
  const draft = useTransactionEdit(mode === 'edit' ? initial : undefined, fields, form.date)
  const fieldError = fields && validateFormTransaction(fields, form.date, assets, categories, draft.previous)
  const savingDisabled = saving || !!purchaseNotice || !!draft.notice || (!!draft.creation && !fieldError && !draft.guard)

  async function submit(continueAfter: boolean) {
    if (busy || purchaseNotice || draft.notice) return
    if (!fields) {
      setError(amount === null ? '금액은 1원 이상 100조 원 이하의 정수로 입력해주세요.' : '수수료와 이자는 0 이상 100조 원 이하의 정수로 입력해주세요.')
      return
    }
    if (fieldError) { setError(fieldError); return }
    if (!form.date || form.date > todayStr()) {
      setError('오늘까지의 거래 날짜를 선택해주세요.')
      return
    }
    if (!draft.guard) {
      setError('거래에 연결된 자산을 확인해주세요.')
      return
    }

    setSaving(true)
    setError('')

    try {
      const payload = {
        ...fields, date: form.date, content: form.content, note: form.note,
        wishlist_id: purchase?.id,
        wishlist_revision: purchase?.revision,
        ...draft.guard,
        month_start_day: mode === 'edit' && form.date !== initial.date ? getMonthStartDay() : undefined,
      }

      const res = mode === 'edit' && transactionId
        ? await ledgerRequest(`/api/transactions/${transactionId}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          })
        : await ledgerRequest('/api/transactions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          }, session.current)

      if (!res.ok) {
        const data = await res.json()
        draft.handleConflict(data?.error_detail)
        if (data?.error_detail?.code === 'ALREADY_APPLIED') transactionsChanged({ recurring: true })
        if (purchase && (data?.error_detail?.code === 'CONFLICT' || res.status === 404)) {
          if (data?.error_detail?.code === 'CONFLICT') setPurchaseResult(data.error)
          await refreshWishlist({ purchase: true })
        }
        setError(data.error ?? '저장 중 오류가 발생했습니다')
        return
      }

      if (purchase) {
        const saved = await res.json()
        if (!saved?.id || saved.type !== 'expense') throw new Error('Invalid purchase receipt')
        const items = await refreshWishlist({ notify: true, purchase: true })
        const item = items?.find(row => row.id === purchase.id)
        if (items && (!item?.is_done || item.revision !== purchase.revision + 1)) {
          setPurchaseResult('구매 지출 저장 후 위시리스트가 변경됐습니다. 현재 내역을 확인해주세요.')
          return
        }
        router.back()
        return
      }
      transactionsChanged({ recurring: payload.month_start_day !== undefined || res.headers.get('X-Recurring-Moved') === '1' })
      if (continueAfter) {
        session.current = {}
        draft.reset()
        setForm(f => ({ ...f, amount: '', content: '', note: '', fee: '' }))
      } else {
        router.back()
      }
    } catch {
      setError('네트워크 오류가 발생했습니다')
    } finally {
      setSaving(false)
    }
  }

  const fromAssets = withSelectedAssets(
    form.type === 'loan_repayment' ? repaymentFromAssets : selectableAssets,
    assets,
    [form.fromAssetId]
  )
  const toAssets = withSelectedAssets(
    form.type === 'loan_repayment'
    ? loanAssets.filter(a => a.id !== form.fromAssetId)
    : selectableAssets.filter(a => a.id !== form.fromAssetId),
    assets,
    [form.toAssetId]
  )

  return (
    <div inert={saving} className="flex flex-col min-h-full">
      {/* 헤더 */}
      <div className="sticky top-0 z-10 bg-[var(--color-surface)] border-b border-[var(--color-border)]">
        <div className="flex items-center justify-between px-4 py-3">
          <button
            onClick={() => router.back()}
            className="inline-flex h-11 w-11 items-center justify-center rounded-xl hover:bg-[var(--color-surface-sub)] transition-colors"
            aria-label="뒤로"
          >
            <ChevronLeft size={20} className="text-[var(--color-text)]" />
          </button>
          <h1 className="text-[17px] font-bold text-[var(--color-text)]">
            {mode === 'new' ? '내역 추가' : '거래 수정'}
          </h1>
          {mode === 'edit' ? (
            <button
              onClick={() => draft.previous && openDelete(draft.previous)}
              className="inline-flex h-11 w-11 items-center justify-center rounded-xl hover:bg-[var(--color-surface-sub)] transition-colors"
              aria-label="삭제"
            >
              <Trash2 size={18} className="text-[var(--color-expense)]" />
            </button>
          ) : (
            <div className="w-11" />
          )}
        </div>

        {purchaseNotice ? (
          <div role="alert" className="px-4 pb-3 text-sm font-medium">
            <p className="text-[var(--color-expense)]">{purchaseNotice}</p>
            <Link className="text-[var(--color-primary)]" href="/wishlist">위시리스트로 돌아가기</Link>
          </div>
        ) : (draft.notice || error) && (
          <p role="alert" className="px-4 pb-3 text-sm text-[var(--color-expense)] font-medium">{draft.notice || error}</p>
        )}
        {purchase ? (
          !purchaseNotice && <p className="px-4 pb-3 text-sm break-all text-[var(--color-text-sub)]">지출을 저장하면 위시리스트의 ‘{purchase.name}’ 항목도 완료됩니다.</p>
        ) : (
          <div className="flex border-t border-[var(--color-border)]">
            {TYPES.map(t => (
              <button
                key={t}
                onClick={() => handleTypeChange(t)}
                className={`flex-1 py-2.5 text-sm font-medium transition-colors border-b-2 ${
                  form.type === t
                    ? 'border-[var(--color-primary)] text-[var(--color-primary)]'
                    : 'border-transparent text-[var(--color-text-sub)] hover:text-[var(--color-text)]'
                }`}
              >
                {TYPE_LABELS[t]}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* 폼 본문 */}
      <div className="flex-1 px-4 py-5 space-y-5 pb-32">

        {/* 금액 */}
        <div>
          <label htmlFor="transaction-amount" className="text-xs font-medium text-[var(--color-text-sub)] mb-1.5 block">금액</label>
          <div className="flex items-center gap-2 rounded-xl px-4 focus-within:outline focus-within:outline-[var(--color-primary)] transition-colors" style={{ background: 'rgba(0,23,51,0.02)', border: '1px solid rgba(2,32,71,0.05)' }}>
            <input
              id="transaction-amount"
              type="text"
              inputMode="numeric"
              {...wonInputProps(form.amount, value => set('amount', value))}
              aria-invalid={amount === null}
              placeholder="0"
              className={`min-w-0 flex-1 text-right leading-[42px] font-bold text-[var(--color-text)] bg-transparent py-4 outline-none placeholder:text-[var(--color-text-placeholder)] ${form.amount.length > 12 ? 'text-[18px]' : 'text-[28px]'}`}
            />
            <span className="text-lg font-bold text-[var(--color-text-sub)] shrink-0">원</span>
          </div>
        </div>

        {/* 날짜 */}
        <div>
          <label className="text-xs font-medium text-[var(--color-text-sub)] mb-1.5 block">날짜</label>
          <div className="flex gap-2">
            <input
              type="date"
              max={todayStr()}
              value={form.date}
              onChange={e => set('date', e.target.value)}
              className="tds-field flex-1 min-w-0 !w-auto"
            />
            <button
              type="button"
              onClick={() => set('date', todayStr())}
              className="px-3 py-2.5 text-sm font-medium text-[var(--color-primary)] bg-[var(--color-primary-subtle)] rounded-xl shrink-0"
            >
              오늘
            </button>
          </div>
          {draft.snapshot && fields && !fieldError && (
            <TransactionBalancePreview snapshot={draft.snapshot} fields={fields} date={form.date} refreshed={draft.refreshed} />
          )}
        </div>

        {/* 자산 (수입/지출) */}
        {showSingleAsset && (
          <div>
            <label className="text-xs font-medium text-[var(--color-text-sub)] mb-1.5 block">자산</label>
            <select
              value={form.assetId}
              onChange={e => set('assetId', e.target.value)}
              className="tds-field"
            >
              <option value="">자산 선택</option>
              {singleAssetOptions.map(a => (
                <option key={a.id} value={a.id}>{a.name}{!a.visible ? ' (숨김)' : ''}</option>
              ))}
            </select>
          </div>
        )}

        {/* 출금/입금 계좌 (이체/대출상환) */}
        {showFromTo && (
          <>
            <div>
              <label className="text-xs font-medium text-[var(--color-text-sub)] mb-1.5 block">출금 계좌</label>
              <select
                value={form.fromAssetId}
                onChange={e => set('fromAssetId', e.target.value)}
                className="tds-field"
              >
                <option value="">계좌 선택</option>
                {fromAssets.map(a => (
                  <option key={a.id} value={a.id}>{a.name}{!a.visible ? ' (숨김)' : ''}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-xs font-medium text-[var(--color-text-sub)] mb-1.5 block">
                {form.type === 'loan_repayment' ? '대출 계좌' : '입금 계좌'}
              </label>
              <select
                value={form.toAssetId}
                onChange={e => set('toAssetId', e.target.value)}
                className="tds-field"
              >
                <option value="">계좌 선택</option>
                {toAssets.map(a => (
                  <option key={a.id} value={a.id}>{a.name}{!a.visible ? ' (숨김)' : ''}</option>
                ))}
              </select>
            </div>
          </>
        )}

        {/* 수수료/이자 */}
        {showFromTo && (
          <div>
            <label className="text-xs font-medium text-[var(--color-text-sub)] mb-1.5 block">
              {form.type === 'loan_repayment' ? '이자 금액 (선택)' : '수수료 (선택)'}
            </label>
            <div className="flex items-center gap-2 rounded-xl px-3 focus-within:outline focus-within:outline-[var(--color-primary)] transition-colors" style={{ background: 'rgba(0,23,51,0.02)', border: '1px solid rgba(2,32,71,0.05)' }}>
              <input
                type="text"
                inputMode="numeric"
                aria-label={form.type === 'loan_repayment' ? '이자' : '수수료'}
                {...wonInputProps(form.fee, value => set('fee', value))}
                aria-invalid={fee === null}
                placeholder="0"
                className="min-w-0 flex-1 text-right text-[16px] text-[var(--color-text)] bg-transparent py-2.5 outline-none placeholder:text-[var(--color-text-placeholder)]"
              />
              <span className="text-sm text-[var(--color-text-sub)] shrink-0">원</span>
            </div>
          </div>
        )}

        {/* 분류 (수입/지출) */}
        {showCategory && (
          <div>
            <label className="text-xs font-medium text-[var(--color-text-sub)] mb-2 block">분류</label>
            {currentCategories.length === 0 ? (
              <p className="text-sm text-[var(--color-text-sub)] py-2">
                카테고리가 없습니다. 설정에서 추가해 주세요.
              </p>
            ) : (
              <div className="grid grid-cols-4 gap-2">
                {currentCategories.map(c => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setForm(f => ({ ...f, categoryId: c.id, assetId: c.default_asset_id || f.assetId }))}
                    className={`flex flex-col items-center gap-1 px-1 py-3 rounded-xl text-xs transition-colors border ${
                      form.categoryId === c.id
                        ? 'bg-[var(--color-primary-subtle)] text-[var(--color-primary)] border-[var(--color-primary)]'
                        : 'bg-[var(--color-surface-sub)] text-[var(--color-text-body)] border-transparent hover:border-[var(--color-border-strong)]'
                    }`}
                  >
                    <CatIcon icon={c.icon || '📦'} id={c.id} size={28} />
                    <span className="truncate w-full text-center leading-tight">{c.name}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {draft.creation && !fieldError && (
          <NewTransactionPreview snapshot={draft.creation} choose={draft.choose}
            previewRef={draft.previewRef} refreshed={draft.refreshed} />
        )}

        {/* 내용 */}
        <div>
          <label className="text-xs font-medium text-[var(--color-text-sub)] mb-1.5 block">내용</label>
          <div ref={contentRef} className="relative">
            <input
              type="text"
              value={form.content}
              onChange={e => { set('content', e.target.value); setShowSuggestions(true) }}
              onFocus={() => setShowSuggestions(true)}
              onBlur={() => setTimeout(() => setShowSuggestions(false), 150)}
              placeholder="내용을 입력하세요"
              className="tds-field"
            />
            {showSuggestions && filteredSuggestions.length > 0 && (
              <div className="absolute z-20 left-0 right-0 top-full mt-1 bg-[var(--color-surface)] border border-[var(--color-border)] rounded-xl shadow-[0px_4px_12px_rgba(0,0,0,0.12)] overflow-hidden">
                {filteredSuggestions.slice(0, 6).map(s => (
                  <button
                    key={s}
                    type="button"
                    onMouseDown={() => { set('content', s); setShowSuggestions(false) }}
                    className="w-full text-left px-4 py-2.5 text-sm text-[var(--color-text)] hover:bg-[var(--color-surface-sub)] transition-colors border-b border-[var(--color-border)] last:border-0"
                  >
                    {s}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* 메모 */}
        <div>
          <label className="text-xs font-medium text-[var(--color-text-sub)] mb-1.5 block">메모 (선택)</label>
          <input
            type="text"
            value={form.note}
            onChange={e => set('note', e.target.value)}
            placeholder="메모를 입력하세요"
            className="tds-field"
          />
        </div>

      </div>

      {/* 하단 버튼 */}
      <div className="fixed left-0 right-0 z-10 bg-[var(--color-surface)] border-t border-[var(--color-border)] px-4 py-3 flex gap-2 md:static md:mt-auto" style={{ bottom: 'var(--bottom-nav-total)' }}>
        {mode === 'new' && !purchase && (
          <button
            type="button"
            onClick={() => submit(true)}
            disabled={savingDisabled}
            className="flex-1 h-14 rounded-xl border border-[var(--color-border)] text-[15px] font-semibold text-[var(--color-text)] hover:bg-[var(--color-surface-sub)] transition-colors disabled:opacity-50"
          >
            저장 후 계속
          </button>
        )}
        <button
          type="button"
          onClick={() => submit(false)}
          disabled={savingDisabled}
          className={`${mode === 'new' && !purchase ? 'flex-1' : 'w-full'} h-14 rounded-xl bg-[var(--color-primary)] text-white text-[15px] font-semibold hover:bg-[var(--color-primary-hover)] transition-colors disabled:opacity-50`}
        >
          {saving ? '저장 중…' : '저장'}
        </button>
      </div>

      <ConfirmDialog {...dialogProps} />
    </div>
  )
}
