'use client'

import { useTransactionDelete } from '@/components/transaction/useTransactionDelete'
import TransactionBalancePreview, { NewTransactionPreview } from './TransactionBalancePreview'
import { useTransactionEdit } from './useTransactionEdit'
import { useLedgerRequest } from '@/lib/use-ledger-request'

import { useState, useEffect, useLayoutEffect, useRef } from 'react'
import { formatWonInput, parseWonInput, wonInputProps } from '@/lib/won-input'
import { appendDigit, evaluateAmount, type Op } from './transactionInput'
import type { ReactNode } from 'react'
import { Repeat, ChevronDown, ChevronRight } from 'lucide-react'
import { transactionFields, validateFormTransaction } from '@/components/transaction/transactionFields'
import { isDebtAssetType } from '@/lib/finance'
import { useStore } from '@/lib/store'
import { formatRecurringSchedule, formatAmount, todayStr } from '@/lib/utils'
import { isRecurringApplied, recurringMonth } from '@/lib/recurring'
import { groupAssets } from '@/lib/assetGroups'
import type { Asset, RecurringTransaction, Transaction } from '@/lib/types'
import CatIcon from '@/components/ui/CatIcon'
import ConfirmDialog from '@/components/ui/ConfirmDialog'
import AssetGroupPicker from '@/components/ui/AssetGroupPicker'

type TxType = 'expense' | 'income' | 'transfer' | 'loan_repayment'
// 하단 스왑 패널: 활성 필드별로 키패드/분류 그리드/자산 그룹 중 하나를 보여준다. null이면 패널 숨김(텍스트·날짜 입력 중).
type Panel = 'amount' | 'category' | 'asset' | 'from' | 'to' | null

const TYPE_LABELS: Record<TxType, string> = {
  expense: '지출', income: '수입', transfer: '이체', loan_repayment: '대출상환',
}
const TYPES: TxType[] = ['income', 'expense', 'transfer', 'loan_repayment']

const OP_SYMBOL: Record<Op, string> = { '+': '+', '-': '−', '*': '×', '/': '÷' }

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

function fmtKorean(n: number): string {
  if (!n) return ''
  const eok = Math.floor(n / 100000000)
  const man = Math.floor((n % 100000000) / 10000)
  const rest = n % 10000
  const parts: string[] = []
  if (eok) parts.push(`${eok}억`)
  if (man) parts.push(`${man.toLocaleString('ko-KR')}만`)
  if (rest) parts.push(rest.toLocaleString('ko-KR'))
  return parts.join(' ') + '원'
}

interface Props {
  open: boolean
  onClose: () => void
  recurringList: RecurringTransaction[]
  monthStartDay: number
  mode?: 'new' | 'edit'
  initial?: Transaction
  transactionId?: string
  /** 새 거래 기본 날짜 'YYYY-MM-DD' (달력에서 특정 날 추가 시). 미지정 시 오늘 */
  defaultDate?: string
  recurringDraft?: { template: RecurringTransaction; conflict?: string }
}

function isSheetTxType(type: string): type is TxType {
  return type === 'expense' || type === 'income' || type === 'transfer' || type === 'loan_repayment'
}

export default function AddTransactionSheet({ open, onClose, recurringList, monthStartDay, mode = 'new', initial, transactionId, defaultDate, recurringDraft }: Props) {
  const ledgerRequest = useLedgerRequest()
  const session = useRef({})
  const { categories, assets, transactionsChanged } = useStore()

  const [type, setType] = useState<TxType>('expense')
  // 계산기 상태: digits=현재 입력 중 숫자, acc=누산값, op=대기 연산자
  const [digits, setDigits] = useState('')
  const [acc, setAcc] = useState<number | null>(null)
  const [op, setOp] = useState<Op | null>(null)
  const [catId, setCatId] = useState('')
  const [assetId, setAssetId] = useState('')
  const [fromAssetId, setFromAssetId] = useState('')
  const [toAssetId, setToAssetId] = useState('')
  const [feeStr, setFeeStr] = useState('')
  const [date, setDate] = useState(todayStr())
  const [content, setContent] = useState('')
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [panel, setPanel] = useState<Panel>('amount')
  const { openDelete, dialogProps } = useTransactionDelete(() => {
    transactionsChanged()
    onClose()
  })
  const busy = saving || dialogProps.open
  // Keep the version that supplied the form values across background list refreshes.
  const [selectedRecurring, setSelectedRecurring] = useState<RecurringTransaction | null>(null)

  const calculation = evaluateAmount(digits, acc, op)
  const { amount } = calculation

  const selectableAssets = assets
  const loanAssets = selectableAssets.filter(a => a.group_type === 'loan')
  const repaymentFromAssets = selectableAssets.filter(a => !isDebtAssetType(a.group_type))
  const currentCats = withSelectedCategories(
    categories.filter(c => c.type === (type === 'income' ? 'income' : 'expense') && c.visible),
    categories,
    [catId]
  )

  const showCategory = type === 'expense' || type === 'income'
  const showFromTo = type === 'transfer' || type === 'loan_repayment'

  const month = open && date ? recurringMonth(date, monthStartDay) : ''
  const currentTemplate = selectedRecurring && recurringList.find(r => r.id === selectedRecurring.id)
  const templateChanged = selectedRecurring &&
    (!currentTemplate?.enabled || currentTemplate.revision !== selectedRecurring.revision)
  const alreadyApplied = currentTemplate && isRecurringApplied(currentTemplate, month)
  const fee = showFromTo ? parseWonInput(feeStr) : 0
  const inputError = calculation.error || (
    templateChanged ? (currentTemplate?.enabled
      ? '반복 거래가 변경됐습니다. 최신 내용을 확인한 뒤 항목을 다시 선택해주세요.'
      : '선택한 반복 거래를 사용할 수 없습니다. 목록을 확인해주세요.') :
    alreadyApplied ? '해당 회계월에는 이미 적용됐습니다. 거래 날짜를 확인해주세요.' :
    fee === null ? '수수료와 이자는 0 이상 100조 원 이하의 정수로 입력해주세요.' :
    type === 'loan_repayment' && amount > 0 && fee > amount ? '이자는 상환 금액을 초과할 수 없습니다.' :
    op && digits && calculation.value > 0 && !Number.isInteger(calculation.value) ? '원 단위로 반올림하려면 = 버튼을 눌러주세요.' : ''
  )

  const fields = transactionFields({
    type,
    amount,
    category_id: catId,
    asset_id: assetId,
    from_asset_id: fromAssetId,
    to_asset_id: toAssetId,
    fee: fee ?? 0,
  })
  const draft = useTransactionEdit(mode === 'edit' ? initial : undefined, open ? fields : null, date)
  const fieldsReady = !templateChanged && !alreadyApplied && !!date && date <= todayStr() &&
    calculation.canSave && fee !== null && validateFormTransaction(fields, date, assets, categories, draft.previous) === null
  const isValid = fieldsReady && !!draft.guard && !draft.notice

  // Load the selected date before the sheet is interactive. A background
  // refresh of the same entry must not reset an edit in progress.
  useLayoutEffect(() => {
    if (!open) return
    session.current = {}
    draft.reset()
    if (mode === 'edit' && initial) {
      const rawType = initial.type
      const t: TxType = rawType === 'income' || rawType === 'transfer' || rawType === 'loan_repayment' ? rawType : 'expense'
      setType(t)
      setDigits(initial.amount > 0 ? String(initial.amount) : '')
      setCatId(initial.category_id ?? '')
      setAssetId(initial.asset_id ?? '')
      setFromAssetId(initial.from_asset_id ?? '')
      setToAssetId(initial.to_asset_id ?? '')
      setFeeStr(initial.fee > 0 ? initial.fee.toLocaleString('ko-KR') : '')
      setDate(initial.date ?? todayStr())
      setContent(initial.content ?? '')
      setNote(initial.note ?? '')
    } else {
      setType('expense')
      setDigits('')
      setCatId('')
      setAssetId(selectableAssets[0]?.id ?? '')
      setFromAssetId(selectableAssets[0]?.id ?? '')
      setToAssetId(loanAssets[0]?.id ?? selectableAssets[1]?.id ?? '')
      setFeeStr('')
      setContent('')
      setNote('')
      setDate(defaultDate ?? todayStr())
    }
    setSelectedRecurring(null)
    setAcc(null)
    setOp(null)
    setPanel('amount')
    setSaving(false)
    setSaveError('')
    if (mode === 'new' && recurringDraft) {
      applyRecurringTemplate(recurringDraft.template)
      setPanel(null)
      if (recurringDraft.conflict) {
        draft.handleConflict({ code: 'CHECKPOINT_CONFLICT' })
        setSaveError(recurringDraft.conflict)
      }
    }
  }, [open, mode, transactionId, recurringDraft])

  useEffect(() => {
    if (!open) return
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose()
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [open, onClose, busy])

  function resetCalc(initialDigits = '') {
    setDigits(initialDigits)
    setAcc(null)
    setOp(null)
  }

  function handleType(t: TxType) {
    if (t === type) return
    setSelectedRecurring(null)
    setSaveError('')
    setFeeStr('')
    setType(t)
    setCatId('')
    if (t === 'loan_repayment') {
      setToAssetId(loanAssets[0]?.id ?? '')
      setFromAssetId(repaymentFromAssets[0]?.id ?? '')
    } else if (t === 'transfer') {
      setToAssetId(selectableAssets.find(a => a.id !== fromAssetId)?.id ?? '')
    }
    setPanel('amount')
  }

  function applyRecurringTemplate(r: RecurringTransaction) {
    if (!isSheetTxType(r.type)) return
    draft.clearChoices()
    setSaveError('')
    setSelectedRecurring(r)
    setType(r.type)
    resetCalc(r.amount > 0 ? String(r.amount) : '')
    setCatId(r.category_id ?? '')
    setAssetId(r.asset_id ?? '')
    setFromAssetId(r.from_asset_id ?? '')
    setToAssetId(r.to_asset_id ?? '')
    setFeeStr(r.fee > 0 ? r.fee.toLocaleString('ko-KR') : '')
    setContent(r.content ?? '')
    setNote(r.note ?? '')
  }

  // ── 계산기 키패드 핸들러 ──
  function onDigitPress(d: string) {
    setDigits(prev => appendDigit(prev, d))
  }

  function onOpPress(nextOp: Op) {
    if (calculation.error) return
    if (digits === '') {
      if (acc !== null) setOp(nextOp)
      return
    }
    setAcc(calculation.value)
    setOp(nextOp)
    setDigits('')
  }

  function onEquals() {
    if (op === null || digits === '' || calculation.error) return
    resetCalc(String(amount))
  }

  function onBackspace() {
    if (digits !== '') {
      setDigits(prev => prev.slice(0, -1))
    } else if (op !== null) {
      resetCalc(acc !== null && Number.isInteger(acc) && acc >= 0 ? String(acc) : '')
    }
  }

  async function submit(continueAdding: boolean) {
    if (!isValid || busy || (mode === 'edit' && (!transactionId || !initial))) return
    setSaving(true)
    setSaveError('')

    const fromTemplate = mode === 'new' && selectedRecurring
    const payload = {
      ...draft.guard,
      ...(mode === 'edit' && date !== initial?.date && { month_start_day: monthStartDay }),
      ...(fromTemplate && {
        recurring_id: fromTemplate.id, recurring_revision: fromTemplate.revision, month_start_day: monthStartDay,
      }),
      ...fields,
      date,
      content,
      note,
    }

    try {
      const url = mode === 'edit' && transactionId
        ? `/api/transactions/${transactionId}`
        : '/api/transactions'
      const res = await ledgerRequest(url, {
        method: mode === 'edit' && transactionId ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }, session.current)
      if (res.ok) {
        // A date edit can change the applied month under another cached cutoff.
        transactionsChanged({ recurring: payload.month_start_day !== undefined || res.headers.get('X-Recurring-Moved') === '1' })
        if (continueAdding) {
          session.current = {}
          draft.reset()
          resetCalc('')
          setFeeStr('')
          setContent('')
          setNote('')
          setSelectedRecurring(null)
          setPanel('amount')
        } else {
          onClose()
        }
      } else {
        const result = await res.json()
        const code = result.error_detail?.code
        if (draft.handleConflict(result.error_detail)) setPanel(null)
        if (code === 'ALREADY_APPLIED' || (fromTemplate && ['CONFLICT', 'INVALID_TARGET'].includes(code)))
          transactionsChanged({ recurring: true })
        setSaveError(result.error || '거래를 저장하지 못했습니다.')
      }
    } catch {
      setSaveError('저장 결과를 확인하지 못했습니다. 입력을 유지한 채 다시 시도해주세요.')
    } finally {
      setSaving(false)
    }
  }

  const toneColor =
    type === 'income' ? 'var(--color-income)' :
    type === 'expense' ? 'var(--color-expense)' :
    'var(--color-primary)'

  if (!open) return null

  // 진행 중 수식 힌트 (예: "12,000 + 3,000")
  const exprHint = op !== null && acc !== null
    ? `${acc.toLocaleString('ko-KR')} ${OP_SYMBOL[op]}${digits ? ' ' + formatWonInput(digits) : ''}`
    : calculation.error ? digits : ''

  const recurringOptions = recurringList.filter(r => r.enabled && isSheetTxType(r.type))

  const selectedCat = currentCats.find(c => c.id === catId)
  const assetById = (id: string) => assets.find(a => a.id === id)
  const assetLabel = (a?: Asset) => a ? `${a.name}${!a.visible ? ' (숨김)' : ''}` : '선택'

  // 자산 선택 풀 (showFromTo는 from/to 별도 제약)
  const incomeExpensePool = withSelectedAssets(selectableAssets, assets, [assetId])
  const fromPool = withSelectedAssets(type === 'loan_repayment' ? repaymentFromAssets : selectableAssets, assets, [fromAssetId])
  const toPool = withSelectedAssets(type === 'loan_repayment'
    ? loanAssets.filter(a => a.id !== fromAssetId)
    : selectableAssets.filter(a => a.id !== fromAssetId), assets, [toAssetId])

  return (
    <>
      {/* Backdrop */}
      <div
        className="fixed inset-0 z-[59] touch-none"
        style={{
          background: 'rgba(2,9,19,0.5)',
          animation: 'tds-fade-in 180ms ease-out both',
        }}
        onClick={busy ? undefined : onClose}
      />

      {/* Sheet */}
      <div
        inert={saving}
        className="fixed inset-x-0 bottom-0 z-[60] flex touch-pan-y flex-col rounded-t-[18px] bg-[var(--color-surface)]"
        style={{
          height: '92%',
          boxShadow: '0 -8px 28px rgba(0,0,0,0.18)',
          animation: 'sheet-slide-up 240ms cubic-bezier(0.2,0.7,0.3,1) both',
        }}
      >
        {/* Handle */}
        <div className="flex shrink-0 touch-none justify-center pb-1 pt-2.5">
          <div className="w-10 h-1 rounded-full bg-[var(--color-border-strong)]" />
        </div>

        {/* Header */}
        <div className="flex shrink-0 touch-none items-center justify-between px-4 py-2.5">
          <button
            onClick={busy ? undefined : onClose}
            className="text-[14px] text-[var(--color-text-sub)] min-w-[44px] text-left"
          >취소</button>
          <span className="text-[16px] font-semibold text-[var(--color-text)]">
            {mode === 'edit' ? '거래 수정' : '내역 추가'}
          </span>
          <div className="flex items-center gap-3">
            {mode === 'new' && (
              <button
                onClick={() => submit(true)}
                disabled={!isValid || saving}
                className="text-[14px] text-[var(--color-text-sub)] disabled:opacity-40"
              >계속</button>
            )}
            {mode === 'edit' && (
              <button
                onClick={() => draft.previous && openDelete(draft.previous)}
                className="text-[14px] text-[var(--color-expense)]"
              >삭제</button>
            )}
            <button
              onClick={() => submit(false)}
              disabled={!isValid || saving}
              className="text-[14px] font-semibold text-[var(--color-primary)] disabled:opacity-40"
            >저장</button>
          </div>
        </div>

        {(draft.notice || inputError || saveError) && <p role="alert" className="px-4 pb-2 text-sm text-[var(--color-expense)]">{draft.notice || inputError || saveError}</p>}
        {fieldsReady && draft.creation && !draft.creation.guard && (
          <button type="button" className="shrink-0 px-4 pb-2 text-left text-sm font-medium text-[var(--color-primary)] underline"
            onClick={() => {
              setPanel(null)
              requestAnimationFrame(() => draft.previewRef.current?.scrollIntoView({ block: 'center' }))
            }}>
            {draft.creation.needsChoice ? '기준 잔액 반영 여부를 선택해주세요' : '예상 잔액을 확인해주세요'}
          </button>
        )}
        {/* Type tabs */}
        <div className="shrink-0 mx-4 mb-2">
          <div className="grid grid-cols-4 p-[3px] bg-[var(--color-surface-sub)] rounded-xl">
            {TYPES.map(t => (
              <button
                key={t}
                onClick={() => handleType(t)}
                className={`py-1.5 text-[13px] font-medium rounded-[9px] transition-colors ${
                  type === t
                    ? 'bg-[var(--color-surface)] shadow-seg text-[var(--color-text)]'
                    : 'text-[var(--color-text-sub)]'
                }`}
              >
                {TYPE_LABELS[t]}
              </button>
            ))}
          </div>
        </div>

        {/* Field list (scrollable) */}
        <div className="min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-contain px-4 pb-2 pt-1">
          {mode === 'new' && recurringOptions.length > 0 && (
            <div className="mb-3">
              <div className="mb-2 flex items-center gap-1.5">
                <Repeat size={14} className="text-[var(--color-primary)]" />
                <p className="text-[12px] font-medium text-[var(--color-text-sub)]">반복 거래</p>
              </div>
              <div className="flex gap-2 overflow-x-auto pb-1">
                {recurringOptions.map(r => (
                  <button
                    key={`${r.id}:${r.revision}`}
                    type="button"
                    disabled={isRecurringApplied(r, month)}
                    onClick={() => applyRecurringTemplate(r)}
                    className={`min-w-[148px] rounded-xl border px-3 py-2 text-left transition-colors disabled:opacity-60 ${
                      selectedRecurring?.id === r.id && !templateChanged
                        ? 'border-[var(--color-primary)] bg-[var(--color-primary-subtle)]'
                        : 'border-[var(--color-border)] bg-[var(--color-surface-sub)]'
                    }`}
                  >
                    <span className="block truncate text-[13px] font-semibold text-[var(--color-text)]">{r.content}</span>
                    <span className="mt-0.5 block text-[11px] text-[var(--color-text-sub)]">
                      {isRecurringApplied(r, month) ? `${month} 적용 완료` : formatRecurringSchedule(r)}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="divide-y divide-[var(--color-border)]">
            {/* 금액 */}
            <FieldRow label="금액" active={panel === 'amount'} onClick={() => setPanel('amount')}>
              <span className="tabular-nums font-semibold" style={{ color: amount > 0 ? toneColor : 'var(--color-text-sub)' }}>
                {calculation.error ? '—' : formatAmount(amount)}원
              </span>
            </FieldRow>

            {/* 분류 (수입/지출) */}
            {showCategory && (
              <FieldRow label="분류" active={panel === 'category'} onClick={() => setPanel('category')}>
                {selectedCat ? (
                  <span className="flex items-center gap-1.5">
                    <CatIcon icon={selectedCat.icon || '📦'} id={selectedCat.id} size={20} />
                    <span className="font-medium text-[var(--color-text)]">{selectedCat.name}</span>
                  </span>
                ) : (
                  <span className="text-[var(--color-text-sub)]">선택</span>
                )}
              </FieldRow>
            )}

            {/* 자산 (수입/지출) */}
            {showCategory && (
              <FieldRow label="자산" active={panel === 'asset'} onClick={() => setPanel('asset')}>
                <span className={assetById(assetId) ? 'font-medium text-[var(--color-text)]' : 'text-[var(--color-text-sub)]'}>
                  {assetLabel(assetById(assetId))}
                </span>
              </FieldRow>
            )}

            {/* 출금/입금 (이체·대출상환) */}
            {showFromTo && (
              <>
                <FieldRow label="출금 계좌" active={panel === 'from'} onClick={() => setPanel('from')}>
                  <span className={assetById(fromAssetId) ? 'font-medium text-[var(--color-text)]' : 'text-[var(--color-text-sub)]'}>
                    {assetLabel(assetById(fromAssetId))}
                  </span>
                </FieldRow>
                <FieldRow
                  label={type === 'loan_repayment' ? '대출 계좌' : '입금 계좌'}
                  active={panel === 'to'}
                  onClick={() => setPanel('to')}
                >
                  <span className={assetById(toAssetId) ? 'font-medium text-[var(--color-text)]' : 'text-[var(--color-text-sub)]'}>
                    {assetLabel(assetById(toAssetId))}
                  </span>
                </FieldRow>
              </>
            )}

            {showFromTo && (
              <div className="flex items-center gap-3 py-3" onFocus={() => setPanel(null)}>
                <span className="w-[68px] shrink-0 text-[13px] font-medium text-[var(--color-text-sub)]">{type === 'loan_repayment' ? '이자' : '수수료'} (선택)</span>
                <input
                  type="text"
                  inputMode="numeric"
                  aria-label={type === 'loan_repayment' ? '이자' : '수수료'}
                  {...wonInputProps(feeStr, setFeeStr)}
                  aria-invalid={fee === null}
                  placeholder="0"
                  className="tds-field !py-2 !text-[16px] text-right flex-1"
                />
              </div>
            )}

            {/* 날짜 */}
            <div className="flex items-center gap-3 py-3">
              <span className="w-[68px] shrink-0 text-[13px] font-medium text-[var(--color-text-sub)]">날짜</span>
              <input
                type="date"
                max={todayStr()}
                value={date}
                onChange={e => { setDate(e.target.value); setSaveError('') }}
                onFocus={() => setPanel(null)}
                className="tds-field flex-1 min-w-0 !py-2 !text-[16px]"
              />
              <button
                onClick={() => { setDate(todayStr()); setSaveError('') }}
                className="px-3 py-2 text-[13px] font-semibold text-[var(--color-primary)] bg-[var(--color-primary-subtle)] rounded-xl shrink-0"
              >오늘</button>
            </div>
            {draft.snapshot && isValid && (
              <TransactionBalancePreview snapshot={draft.snapshot} fields={fields} date={date} refreshed={draft.refreshed} />
            )}
            {draft.creation && fieldsReady && (
              <NewTransactionPreview snapshot={draft.creation} choose={draft.choose}
                previewRef={draft.previewRef} refreshed={draft.refreshed} />
            )}

            {/* 내용 */}
            <div className="flex items-center gap-3 py-3">
              <span className="w-[68px] shrink-0 text-[13px] font-medium text-[var(--color-text-sub)]">내용</span>
              <input
                type="text"
                value={content}
                onChange={e => setContent(e.target.value)}
                onFocus={() => setPanel(null)}
                placeholder={
                  type === 'income' ? '예: 5월 급여' :
                  type === 'transfer' ? '예: 이체 메모' :
                  type === 'loan_repayment' ? '예: 대출 상환' :
                  '예: 점심 식사'
                }
                className="tds-field !py-2 !text-[16px] flex-1"
              />
            </div>

            {/* 메모 */}
            <div className="flex items-center gap-3 py-3">
              <span className="w-[68px] shrink-0 text-[13px] font-medium text-[var(--color-text-sub)]">메모</span>
              <input
                type="text"
                value={note}
                onChange={e => setNote(e.target.value)}
                onFocus={() => setPanel(null)}
                placeholder="메모 (선택)"
                className="tds-field !py-2 !text-[16px] flex-1"
              />
            </div>
          </div>
        </div>

        {/* ── 하단 스왑 패널 ── */}
        {panel === 'amount' && (
          <div
            className="shrink-0 border-t border-[var(--color-border)] bg-[var(--color-surface-sub)]"
            style={{ padding: `8px 12px calc(8px + env(safe-area-inset-bottom, 0px))` }}
          >
            {/* 키패드 헤더: 평가 결과 + 수식 힌트 */}
            <div className="flex items-end justify-between px-1 pb-2">
              <span className="min-w-0 truncate text-[12px] text-[var(--color-text-sub)] tabular-nums">{exprHint || (amount > 0 ? fmtKorean(amount) : '')}</span>
              <span className="tabular-nums font-bold leading-none" style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: amount >= 1e11 ? 18 : 26, color: toneColor }}>
                {calculation.error ? '—' : formatAmount(amount)}<span className="ml-0.5 text-[15px] font-semibold text-[var(--color-text-sub)]">원</span>
              </span>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8 }}>
              {/* Row 1: 연산자 */}
              {(['/', '*', '-', '+'] as Op[]).map(o => (
                <KeyBtn key={o} onClick={() => onOpPress(o)} variant={op === o ? 'op-active' : 'op'}>{OP_SYMBOL[o]}</KeyBtn>
              ))}
              {/* Row 2 */}
              {['7', '8', '9'].map(d => <KeyBtn key={d} onClick={() => onDigitPress(d)}>{d}</KeyBtn>)}
              <KeyBtn onClick={onBackspace} variant="util">⌫</KeyBtn>
              {/* Row 3 */}
              {['4', '5', '6'].map(d => <KeyBtn key={d} onClick={() => onDigitPress(d)}>{d}</KeyBtn>)}
              <KeyBtn onClick={() => resetCalc('')} variant="util">C</KeyBtn>
              {/* Row 4 */}
              {['1', '2', '3'].map(d => <KeyBtn key={d} onClick={() => onDigitPress(d)}>{d}</KeyBtn>)}
              <KeyBtn onClick={onEquals} variant="op">=</KeyBtn>
              {/* Row 5 */}
              <KeyBtn onClick={() => onDigitPress('0')} span2>0</KeyBtn>
              <button
                onClick={() => (op !== null ? onEquals() : submit(false))}
                disabled={saving || (op !== null ? !digits || !!calculation.error : !isValid)}
                className="h-12 rounded-xl text-white text-[15px] font-semibold flex items-center justify-center gap-1 disabled:opacity-50 active:opacity-80 transition-opacity"
                style={{ gridColumn: 'span 2', background: toneColor }}
              >
                {op !== null ? '=' : (saving ? '저장 중…' : '저장')}
              </button>
            </div>
          </div>
        )}

        {panel === 'category' && (
          <SwapPanel title="분류 선택">
            {currentCats.length === 0 ? (
              <p className="py-6 text-center text-[13px] text-[var(--color-text-sub)]">등록된 분류가 없습니다.</p>
            ) : (
              <div className="grid grid-cols-3 gap-2">
                {currentCats.map(c => (
                  <button
                    key={c.id}
                    onClick={() => {
                      setCatId(c.id)
                      if (c.default_asset_id) {
                        setAssetId(c.default_asset_id)
                        setPanel('amount')
                      } else {
                        setPanel('asset')
                      }
                    }}
                    className={`flex flex-col items-center gap-1 rounded-xl border px-2 py-2.5 transition-colors ${
                      catId === c.id
                        ? 'border-[var(--color-primary)] bg-[var(--color-primary-subtle)]'
                        : 'border-[var(--color-border)] bg-[var(--color-surface)]'
                    }`}
                  >
                    <CatIcon icon={c.icon || '📦'} id={c.id} size={26} />
                    <span className={`text-[12px] font-medium ${catId === c.id ? 'text-[var(--color-primary)]' : 'text-[var(--color-text-body)]'}`}>{c.name}</span>
                  </button>
                ))}
              </div>
            )}
          </SwapPanel>
        )}

        {panel === 'asset' && (
          <SwapPanel title="자산 선택">
            <AssetGroupPicker pool={incomeExpensePool} selectedId={assetId} onSelect={id => { setAssetId(id); setPanel('amount') }} />
          </SwapPanel>
        )}

        {panel === 'from' && (
          <SwapPanel title="출금 계좌 선택">
            <AssetGroupPicker pool={fromPool} selectedId={fromAssetId} onSelect={id => { setFromAssetId(id); setPanel('to') }} />
          </SwapPanel>
        )}

        {panel === 'to' && (
          <SwapPanel title={type === 'loan_repayment' ? '대출 계좌 선택' : '입금 계좌 선택'}>
            <AssetGroupPicker pool={toPool} selectedId={toAssetId} onSelect={id => { setToAssetId(id); setPanel('amount') }} />
          </SwapPanel>
        )}

        {panel === null && (
          <div
            className="shrink-0 border-t border-[var(--color-border)] bg-[var(--color-surface)]"
            style={{ padding: `8px 16px calc(8px + env(safe-area-inset-bottom, 0px))` }}
          >
            <button
              onClick={() => submit(false)}
              disabled={!isValid || saving}
              className="w-full h-12 rounded-xl text-white text-[15px] font-semibold disabled:opacity-40 active:opacity-80 transition-opacity"
              style={{ background: toneColor }}
            >
              {saving ? '저장 중…' : '저장'}
            </button>
          </div>
        )}
      </div>

      <ConfirmDialog {...dialogProps} />
    </>
  )
}

// ── 필드 리스트 행 ──
function FieldRow({ label, active, onClick, children }: { label: string; active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      onClick={onClick}
      className="flex w-full items-center gap-3 py-3 text-left"
    >
      <span className="w-[68px] shrink-0 text-[13px] font-medium text-[var(--color-text-sub)]">{label}</span>
      <span className={`flex-1 min-w-0 truncate text-[15px] ${active ? '' : ''}`}>{children}</span>
      <ChevronRight size={16} className={active ? 'text-[var(--color-primary)]' : 'text-[var(--color-text-sub)]'} />
    </button>
  )
}

// ── 키패드 버튼 ──
function KeyBtn({ onClick, children, variant = 'digit', span2 }: { onClick: () => void; children: ReactNode; variant?: 'digit' | 'op' | 'op-active' | 'util'; span2?: boolean }) {
  const base = 'h-12 rounded-xl border text-[18px] font-semibold active:opacity-70 transition-colors flex items-center justify-center'
  const styles: Record<string, string> = {
    digit: 'bg-[var(--color-surface)] border-[var(--color-border)] text-[var(--color-text)]',
    op: 'bg-[var(--color-surface)] border-[var(--color-border)] text-[var(--color-primary)]',
    'op-active': 'bg-[var(--color-primary)] border-[var(--color-primary)] text-white',
    util: 'bg-[var(--color-surface)] border-[var(--color-border)] text-[var(--color-text-sub)]',
  }
  return (
    <button onClick={onClick} className={`${base} ${styles[variant]}`} style={span2 ? { gridColumn: 'span 2' } : undefined}>
      {children}
    </button>
  )
}

// ── 분류/자산 스왑 패널 컨테이너 ──
function SwapPanel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div
      className="shrink-0 border-t border-[var(--color-border)] bg-[var(--color-surface-sub)]"
      style={{ padding: `10px 12px calc(10px + env(safe-area-inset-bottom, 0px))` }}
    >
      <p className="px-1 pb-2 text-[12px] font-medium text-[var(--color-text-sub)]">{title}</p>
      <div className="max-h-[42vh] overflow-y-auto overscroll-contain">
        {children}
      </div>
    </div>
  )
}

