'use client'

import { useLedgerRequest } from '@/lib/use-ledger-request'
import { parseWonInput, wonInputProps } from '@/lib/won-input'
import { useLayoutEffect, useRef, useState } from 'react'
import { Trash2 } from 'lucide-react'
import SlideUpSheet from '@/components/ui/SlideUpSheet'
import ConfirmDialog from '@/components/ui/ConfirmDialog'
import { getDebtBalance, isDebtAssetType } from '@/lib/finance'
import { useStore } from '@/lib/store'
import { formatAmount, formatBalance, todayStr } from '@/lib/utils'
import type { Asset, AssetGroupType } from '@/lib/types'

const GROUP_TYPES: { value: AssetGroupType; label: string }[] = [
  { value: 'cash', label: '현금' },
  { value: 'bank', label: '은행' },
  { value: 'card', label: '카드' },
  { value: 'check_card', label: '체크카드' },
  { value: 'prepaid_card', label: '선불카드' },
  { value: 'savings', label: '저축' },
  { value: 'investment', label: '투자' },
  { value: 'minus_account', label: '마이너스통장' },
  { value: 'loan', label: '대출' },
  { value: 'insurance', label: '보험' },
  { value: 'other', label: '기타' },
]

interface FormState {
  name: string
  group_type: AssetGroupType
  group_name: string
  balance: string
  balance_date: string
  visible: boolean
  track_detail: boolean
  savings_tracking: boolean
  target_balance_enabled: boolean
  target_balance: string
  principal: string
  interest_rate: string
  start_date: string
  end_date: string
  payment_day: string
  monthly_payment: string
}

function editableBalance(asset: Asset) {
  return isDebtAssetType(asset.group_type) ? getDebtBalance(asset.balance) : asset.balance
}

function assetToForm(asset: Asset): FormState {
  const displayBalance = editableBalance(asset)
  return {
    name: asset.name,
    group_type: asset.group_type,
    group_name: asset.group_name,
    balance: displayBalance !== 0 ? formatBalance(displayBalance) : '',
    balance_date: asset.balance_date ?? '',
    visible: asset.visible,
    track_detail: asset.track_detail,
    savings_tracking: asset.savings_tracking,
    target_balance_enabled: asset.target_balance_enabled,
    target_balance: asset.target_balance ? formatAmount(asset.target_balance) : '',
    principal: asset.principal ? formatAmount(asset.principal) : '',
    interest_rate: asset.interest_rate ? String(asset.interest_rate) : '',
    start_date: asset.start_date ?? '',
    end_date: asset.end_date ?? '',
    payment_day: asset.payment_day ? String(asset.payment_day) : '',
    monthly_payment: asset.monthly_payment ? formatAmount(asset.monthly_payment) : '',
  }
}

const DEFAULT_FORM: FormState = {
  name: '',
  group_type: 'bank',
  group_name: '',
  balance: '',
  balance_date: todayStr(),
  visible: true,
  track_detail: false,
  savings_tracking: false,
  target_balance_enabled: false,
  target_balance: '',
  principal: '',
  interest_rate: '',
  start_date: '',
  end_date: '',
  payment_day: '',
  monthly_payment: '',
}

function ToggleSwitch({
  checked,
  onClick,
  disabled = false,
  label,
}: {
  checked: boolean
  onClick: () => void
  disabled?: boolean
  label: string
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
        checked ? 'bg-[var(--color-primary)]' : 'bg-[var(--color-border-strong)]'
      } disabled:cursor-not-allowed`}
      aria-checked={checked}
      aria-label={label}
      role="switch"
    >
      <span
        className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${
          checked ? 'translate-x-5' : 'translate-x-0'
        }`}
      />
    </button>
  )
}

interface Props {
  open: boolean
  onClose: () => void
  editing: Asset | null
}

// The list and the edit sheet must describe the same permanent deletion and retry it safely.
export function useAssetDelete(onDeleted?: () => void) {
  const request = useLedgerRequest()
  const { deleteAsset, recoverAsset } = useStore()
  const [target, setTarget] = useState<Asset | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState('')

  async function confirmDelete() {
    if (!target || deleting) return
    setDeleting(true)
    setError('')
    try {
      const res = await request(`/api/assets/${encodeURIComponent(target.id)}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ previous: target }),
      })
      const data = await res.json()
      if (!res.ok || data?.ok !== true || data.deleted_id !== target.id) {
        recoverAsset(target.id, res.status, data?.error_detail)
        setError(res.status < 500 && typeof data?.error === 'string' ? data.error : '삭제 결과를 확인하지 못했습니다. 다시 시도해주세요.')
        return
      }
      deleteAsset(target.id)
      setTarget(null)
      onDeleted?.()
    } catch {
      setError('삭제 결과를 확인하지 못했습니다. 다시 시도해주세요.')
    } finally {
      setDeleting(false)
    }
  }

  return {
    requestDelete(asset: Asset) { setError(''); setTarget(asset) },
    confirming: !!target,
    deleteDialog: (
      <ConfirmDialog
        open={!!target}
        title="자산을 삭제할까요?"
        description={target && (
          <>
            &ldquo;{target.name}&rdquo;을 삭제해도 과거 거래는 남습니다. 연결된 반복 거래는 중지되고, 카테고리 기본 계좌와 저축 목표의 연결은 해제됩니다.
            {error && <span role="alert" className="block mt-2 text-[var(--color-expense)]">{error}</span>}
          </>
        )}
        loading={deleting}
        confirmLabel="삭제"
        onConfirm={confirmDelete}
        onClose={() => setTarget(null)}
      />
    ),
  }
}

export default function AssetForm({ open, onClose, editing }: Props) {
  const ledgerRequest = useLedgerRequest()
  const { assetsChanged, categories, recoverAsset, failedLoads, refresh } = useStore()
  const missing = failedLoads.includes('assets') || failedLoads.includes('categories')
  const session = useRef({})
  const assetCategories = categories.filter(c => c.type === 'asset' && c.visible)
  const [form, setForm] = useState<FormState>(editing ? assetToForm(editing) : DEFAULT_FORM)
  // 편집 중 목록이 새로고침돼도 저장과 삭제 모두 처음 본 값과 비교한다.
  const [original, setOriginal] = useState(editing)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const { requestDelete, confirming, deleteDialog } = useAssetDelete(onClose)
  const busy = saving || confirming

  // 폼은 페이지 마운트 시점이 아니라 "열린 시점"의 자산 값으로 시작해야 한다.
  // 닫혀 있는 동안 거래로 잔액이 바뀌어도 낡은 값이 남지 않도록 열릴 때마다 재동기화. → DESIGN.md LF7
  useLayoutEffect(() => {
    if (!open) return
    session.current = {}
    setForm(editing ? assetToForm(editing) : { ...DEFAULT_FORM, balance_date: todayStr() })
    setOriginal(editing)
    setError('')
    // editing은 의도적으로 deps에서 제외 — 열려 있는 동안 백그라운드 갱신이 입력을 덮지 않도록.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const isLoan = form.group_type === 'loan'
  const forceTrackDetail = form.group_type === 'loan' || form.group_type === 'savings'
  const forceSavingsTracking = form.group_type === 'savings'

  function set<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm(f => ({ ...f, [key]: value }))
  }

  async function handleSubmit() {
    if (busy || missing) return
    if (!form.name.trim()) { setError('자산 이름을 입력해주세요'); return }
    const debt = isDebtAssetType(form.group_type)
    const balance = parseWonInput(form.balance, !debt)
    const target = form.target_balance_enabled ? parseWonInput(form.target_balance) : 0
    const principal = isLoan ? parseWonInput(form.principal) : 0
    const payment = isLoan ? parseWonInput(form.monthly_payment) : 0
    if (balance === null) {
      setError(debt ? '부채 금액은 0원 이상의 정수로 입력해주세요.' : '잔액은 원 단위 정수로 입력해주세요.')
      return
    }
    if (target === null || principal === null || payment === null) {
      const label = target === null ? '목표 유지 금액' : principal === null ? '원금' : '월 상환액'
      setError(label + '을 0원 이상의 정수로 입력해주세요.')
      return
    }
    const rate = Number(form.interest_rate)
    if (isLoan && form.interest_rate && (!/^(?:\d+\.?\d*|\.\d+)$/.test(form.interest_rate) || rate > 100)) {
      setError('이자율은 0에서 100 사이의 숫자로 입력해주세요.')
      return
    }
    if (isLoan && form.payment_day && !/^(?:0?[1-9]|[12]\d|3[01])$/.test(form.payment_day)) {
      setError('상환일은 1일부터 31일 사이로 입력하거나 비워주세요.')
      return
    }
    const balanceChanged = !original || balance !== editableBalance(original)
    const dateChanged = !original || form.balance_date !== original.balance_date
    if ((balanceChanged || dateChanged) && !form.balance_date) {
      setError('잔액 기준일을 입력해주세요.')
      return
    }
    setSaving(true)
    setError('')

    // 잔액을 그대로 둔 정보 수정은 거래별 잔액 반영 상태를 초기화하지 않는다.
    const payload = {
      ...(original && { previous: original }),
      name: form.name.trim(),
      group_type: form.group_type,
      group_name: form.group_name.trim(),
      ...(balanceChanged && { balance }),
      ...((balanceChanged || dateChanged) && { balance_date: form.balance_date }),
      visible: form.visible,
      track_detail: forceTrackDetail || form.track_detail,
      savings_tracking: forceSavingsTracking || form.savings_tracking,
      target_balance_enabled: form.target_balance_enabled,
      target_balance: target,
      ...(isLoan && {
        principal,
        interest_rate: rate,
        start_date: form.start_date || null,
        end_date: form.end_date || null,
        payment_day: Number(form.payment_day),
        monthly_payment: payment,
      }),
    }

    try {
      const res = await ledgerRequest(original ? `/api/assets/${encodeURIComponent(original.id)}` : '/api/assets', {
        method: original ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }, session.current)
      const data = await res.json()
      if (!res.ok || !data?.id || (original && data.id !== original.id)) {
        if (original) recoverAsset(original.id, res.status, data?.error_detail)
        setError(res.status < 500 && typeof data?.error === 'string' ? data.error : '저장 결과를 확인하지 못했습니다. 다시 시도해주세요.')
        return
      }
      await assetsChanged()
      onClose()
    } catch {
      setError('저장 결과를 확인하지 못했습니다. 다시 시도해주세요.')
    } finally {
      setSaving(false)
    }
  }

  const deleteBtn = original ? (
    <button
      type="button"
      disabled={busy || missing}
      onClick={() => requestDelete(original)}
      className="inline-flex h-11 w-11 items-center justify-center rounded-xl hover:bg-[var(--color-surface-sub)] transition-colors"
      aria-label="삭제"
    >
      <Trash2 size={18} className="text-[var(--color-expense)]" />
    </button>
  ) : undefined

  return (
    <>
    {deleteDialog}
    <SlideUpSheet
      open={open}
      onClose={() => { if (!busy) onClose() }}
      title={original ? '자산 수정' : '자산 추가'}
      rightAction={deleteBtn}
    >
      <div inert={busy} className="space-y-4 pb-4">
        {/* 자산 이름 */}
        <div>
          <label className="text-xs font-medium text-[var(--color-text-sub)] mb-1.5 block">자산 이름</label>
          <input
            type="text"
            value={form.name}
            onChange={e => set('name', e.target.value)}
            placeholder="예: 국민은행 통장"
            className="tds-field"
          />
        </div>

        {/* 그룹 유형 */}
        <div>
          <label className="text-xs font-medium text-[var(--color-text-sub)] mb-1.5 block">그룹 유형</label>
          <select
            value={form.group_type}
            onChange={e => {
              const group_type = e.target.value as AssetGroupType
              setForm(f => ({ ...f, group_type, balance: isDebtAssetType(group_type) ? f.balance.replace(/^-/, '') : f.balance }))
            }}
            className="tds-field"
          >
            {GROUP_TYPES.map(g => (
              <option key={g.value} value={g.value}>{g.label}</option>
            ))}
          </select>
        </div>

        {/* 그룹 이름 */}
        <div>
          <label className="text-xs font-medium text-[var(--color-text-sub)] mb-1.5 block">그룹 이름 (선택)</label>
          <input
            type="text"
            value={form.group_name}
            onChange={e => set('group_name', e.target.value)}
            list={assetCategories.length > 0 ? 'asset-category-names' : undefined}
            placeholder="예: 국민은행"
            className="tds-field"
          />
          {assetCategories.length > 0 && (
            <datalist id="asset-category-names">
              {assetCategories.map(c => <option key={c.id} value={c.name} />)}
            </datalist>
          )}
        </div>

        {/* 잔액 */}
        <div>
          <label className="text-xs font-medium text-[var(--color-text-sub)] mb-1.5 block">
            {isDebtAssetType(form.group_type) ? '부채 금액' : '잔액'}
          </label>
          <div className="flex items-center gap-2 rounded-xl px-4 overflow-hidden" style={{ background: "rgba(0,23,51,0.02)", border: "1px solid rgba(2,32,71,0.05)" }}>
            {!isDebtAssetType(form.group_type) && (
              <button
                type="button"
                className="h-11 w-11 text-xl text-[var(--color-text-sub)]"
                aria-label="잔액 부호 전환"
                aria-pressed={form.balance.startsWith('-')}
                onClick={() => set('balance', form.balance.startsWith('-') ? form.balance.slice(1) : '-' + form.balance)}
              >±</button>
            )}
            <input
              type="text"
              inputMode="numeric"
              {...wonInputProps(form.balance, value => set('balance', value), !isDebtAssetType(form.group_type))}
              placeholder="0"
              className="flex-1 min-w-0 text-right text-[22px] font-bold text-[var(--color-text)] bg-transparent py-3 outline-none placeholder:text-[var(--color-text-placeholder)]"
            />
            <span className="text-base font-bold text-[var(--color-text-sub)] shrink-0">원</span>
          </div>
        </div>

        {/* 잔액 기준일 */}
        <div>
          <label className="text-xs font-medium text-[var(--color-text-sub)] mb-1.5 block">잔액 기준일</label>
          <input
            type="date"
            max={todayStr()}
            value={form.balance_date}
            onChange={e => set('balance_date', e.target.value)}
            className="tds-field"
          />
          <p className="mt-1 text-[11px] text-[var(--color-text-sub)]">
            {original ? '기준일만 바꾸면 현재 잔액은 유지됩니다. 잔액이나 기준일을 바꾸면 기준일 당일까지의 기존 거래는 기준 잔액에 포함됩니다.'
              : '기준일 다음 날부터는 자동 반영됩니다. 기준일 당일과 이전 거래는 등록할 때 이미 포함된 금액인지 선택하세요.'}
          </p>
        </div>

        {/* 대출 추가 필드 */}
        {isLoan && (
          <>
            <div className="h-px bg-[var(--color-border)]" />
            <p className="text-xs font-semibold text-[var(--color-text-sub)] uppercase tracking-wide">대출 정보</p>

            <div>
              <label className="text-xs font-medium text-[var(--color-text-sub)] mb-1.5 block">원금</label>
              <div className="flex items-center gap-2 rounded-xl px-3 overflow-hidden" style={{ background: "rgba(0,23,51,0.02)", border: "1px solid rgba(2,32,71,0.05)" }}>
                <input
                  type="text"
                  inputMode="numeric"
                  {...wonInputProps(form.principal, value => set('principal', value))}
                  placeholder="0"
                  className="flex-1 min-w-0 text-right text-[16px] text-[var(--color-text)] bg-transparent py-2.5 outline-none"
                />
                <span className="text-sm text-[var(--color-text-sub)] shrink-0">원</span>
              </div>
            </div>

            <div>
              <label className="text-xs font-medium text-[var(--color-text-sub)] mb-1.5 block">이자율 (%)</label>
              <input
                type="text"
                inputMode="decimal"
                value={form.interest_rate}
                onChange={e => set('interest_rate', e.target.value)}
                placeholder="3.5"
                className="tds-field"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="min-w-0">
                <label className="text-xs font-medium text-[var(--color-text-sub)] mb-1.5 block">시작일</label>
                <input
                  type="date"
                  value={form.start_date}
                  onChange={e => set('start_date', e.target.value)}
                  className="tds-field !py-2.5 !text-[16px] !px-3"
                />
              </div>
              <div className="min-w-0">
                <label className="text-xs font-medium text-[var(--color-text-sub)] mb-1.5 block">만기일 (선택)</label>
                <input
                  type="date"
                  value={form.end_date}
                  onChange={e => set('end_date', e.target.value)}
                  className="tds-field !py-2.5 !text-[16px] !px-3"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="min-w-0">
                <label className="text-xs font-medium text-[var(--color-text-sub)] mb-1.5 block">상환일 (매월 N일)</label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={form.payment_day}
                  onChange={e => set('payment_day', e.target.value)}
                  placeholder="25"
                  className="tds-field !py-2.5 !text-[16px] !px-3"
                />
              </div>
              <div className="min-w-0">
                <label className="text-xs font-medium text-[var(--color-text-sub)] mb-1.5 block">월 상환액</label>
                <div className="flex items-center gap-1 rounded-xl px-3 overflow-hidden" style={{ background: "rgba(0,23,51,0.02)", border: "1px solid rgba(2,32,71,0.05)" }}>
                  <input
                    type="text"
                    inputMode="numeric"
                    {...wonInputProps(form.monthly_payment, value => set('monthly_payment', value))}
                    placeholder="0"
                    className="flex-1 min-w-0 text-right text-[16px] text-[var(--color-text)] bg-transparent py-2.5 outline-none"
                  />
                  <span className="text-xs text-[var(--color-text-sub)] shrink-0">원</span>
                </div>
              </div>
            </div>
          </>
        )}

        <div className="h-px bg-[var(--color-border)]" />

        {/* 집계 토글 */}
        <div className="flex items-center justify-between py-0.5">
          <div>
            <p className="text-sm font-medium text-[var(--color-text)]">집계 포함</p>
            <p className="text-xs text-[var(--color-text-sub)]">OFF 시 합계·대시보드에서만 제외</p>
          </div>
          <ToggleSwitch
            checked={form.visible}
            onClick={() => set('visible', !form.visible)}
            label="집계 포함"
          />
        </div>

        {/* 상세 추적 토글 (loan/savings는 강제 ON) */}
        <div className={`flex items-center justify-between py-0.5 ${forceTrackDetail ? 'opacity-50' : ''}`}>
          <div>
            <p className="text-sm font-medium text-[var(--color-text)]">상세 추적</p>
            <p className="text-xs text-[var(--color-text-sub)]">ON 시 목록 클릭이 상세 페이지로 이동</p>
          </div>
          <ToggleSwitch
            checked={forceTrackDetail || form.track_detail}
            onClick={() => !forceTrackDetail && set('track_detail', !form.track_detail)}
            disabled={forceTrackDetail}
            label="상세 추적"
          />
        </div>

        {/* 저축 추적 토글 (savings는 강제 ON) */}
        <div className={`flex items-center justify-between py-0.5 ${forceSavingsTracking ? 'opacity-50' : ''}`}>
          <div>
            <p className="text-sm font-medium text-[var(--color-text)]">저축 추적</p>
            <p className="text-xs text-[var(--color-text-sub)]">ON 시 재무보고서 저축 집계에 포함</p>
          </div>
          <ToggleSwitch
            checked={forceSavingsTracking || form.savings_tracking}
            onClick={() => !forceSavingsTracking && set('savings_tracking', !form.savings_tracking)}
            disabled={forceSavingsTracking}
            label="저축 추적"
          />
        </div>

        {/* 목표 잔액 토글 */}
        <div className="flex items-center justify-between py-0.5">
          <div>
            <p className="text-sm font-medium text-[var(--color-text)]">목표 잔액</p>
            <p className="text-xs text-[var(--color-text-sub)]">ON 시 부족 금액을 자산 목록에 표시</p>
          </div>
          <ToggleSwitch
            checked={form.target_balance_enabled}
            onClick={() => set('target_balance_enabled', !form.target_balance_enabled)}
            label="목표 잔액"
          />
        </div>

        {form.target_balance_enabled && (
          <div>
            <label className="text-xs font-medium text-[var(--color-text-sub)] mb-1.5 block">목표 유지 금액</label>
            <div className="flex items-center gap-2 rounded-xl px-4 overflow-hidden" style={{ background: "rgba(0,23,51,0.02)", border: "1px solid rgba(2,32,71,0.05)" }}>
              <input
                type="text"
                inputMode="numeric"
                {...wonInputProps(form.target_balance, value => set('target_balance', value))}
                placeholder="0"
                className="flex-1 min-w-0 text-right text-[22px] font-bold text-[var(--color-text)] bg-transparent py-3 outline-none placeholder:text-[var(--color-text-placeholder)]"
              />
              <span className="text-base font-bold text-[var(--color-text-sub)] shrink-0">원</span>
            </div>
          </div>
        )}

        {missing ? (
          <div role="alert" className="text-sm">
            자산 또는 분류를 불러오지 못했습니다. 입력은 유지됩니다.
            <button type="button" className="min-h-11 px-2 text-[var(--color-primary)]" onClick={() => void refresh()}>다시 시도</button>
          </div>
        ) : error && <p role="alert" className="text-sm text-[var(--color-expense)] font-medium">{error}</p>}

        <button
          type="button"
          onClick={handleSubmit}
          disabled={saving || missing}
          className="w-full h-14 rounded-xl bg-[var(--color-primary)] text-white text-[15px] font-semibold hover:bg-[var(--color-primary-hover)] transition-colors disabled:opacity-50"
        >
          {saving ? '저장 중…' : '저장'}
        </button>
      </div>
    </SlideUpSheet>
    </>
  )
}
