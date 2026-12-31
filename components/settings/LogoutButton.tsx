'use client'

import { useState } from 'react'
import { LogOut } from 'lucide-react'
import ConfirmDialog from '@/components/ui/ConfirmDialog'
import { ledgerSession } from '@/lib/ledger-session'

export default function LogoutButton() {
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)

  async function logout() {
    setLoading(true)
    setFailed(false)
    if (await ledgerSession.logout()) return
    setLoading(false)
    setFailed(true)
  }

  return (
    <>
      <button
        type="button"
        onClick={() => { setFailed(false); setOpen(true) }}
        className="flex w-full items-center justify-between rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] px-4 py-3.5 text-left transition-colors hover:bg-[var(--color-surface-sub)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-text)]"
      >
        <span className="text-[15px] text-[var(--color-text)]">로그아웃</span>
        <LogOut size={18} aria-hidden="true" className="text-[var(--color-text-sub)]" />
      </button>
      <ConfirmDialog
        open={open}
        icon={LogOut}
        title="로그아웃할까요?"
        description={
          <>
            <p>이 브라우저에 열린 장부가 모두 닫히고, 저장하지 않은 입력은 사라집니다.</p>
            <p className="mt-2">다른 사람도 쓰는 기기라면 Google 계정에서도 로그아웃해 주세요.</p>
            {failed && (
              <p role="alert" className="mt-3 text-[var(--color-expense)]">
                로그아웃을 확인하지 못했습니다. 아직 로그인된 상태일 수 있습니다. 연결을 확인하고 다시 시도해 주세요.
              </p>
            )}
          </>
        }
        confirmLabel="로그아웃"
        loadingLabel="로그아웃 중..."
        loading={loading}
        onConfirm={logout}
        onClose={() => setOpen(false)}
      />
    </>
  )
}
