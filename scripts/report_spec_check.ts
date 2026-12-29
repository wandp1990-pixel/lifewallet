// REPORT_SPEC 정합성 회귀 테스트 (tsx 순수함수 단위). dev 서버 차단 환경 대체 검증.
// 실행: node_modules/.bin/tsx scripts/report_spec_check.ts
import { buildMonthlyReport, type MonthlyReportInput } from '../lib/report'
import { estimateLoanPayoff } from '../lib/finance'
import { validateGeneratedReport } from '../lib/ai-report'
import type { Asset, Category, Transaction } from '../lib/types'

let pass = 0, fail = 0
function check(name: string, cond: boolean, got?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}  (got: ${JSON.stringify(got)})`) }
}

// ── 빌더 헬퍼 ──
let n = 0
function asset(p: Partial<Asset>): Asset {
  return {
    id: p.id ?? `a${n++}`, group_type: p.group_type ?? 'bank', group_name: '', name: p.name ?? 'asset',
    balance: p.balance ?? 0, balance_date: p.balance_date ?? '', order: 0, visible: p.visible ?? true,
    track_detail: false, savings_tracking: p.savings_tracking ?? false,
    target_balance_enabled: false, target_balance: 0,
    principal: p.principal, interest_rate: p.interest_rate, start_date: p.start_date, end_date: p.end_date,
    payment_day: p.payment_day, monthly_payment: p.monthly_payment,
  }
}
function tx(p: Partial<Transaction>): Transaction {
  return {
    id: p.id ?? `t${n++}`, date: p.date ?? '2026-03-15', type: p.type ?? 'expense', amount: p.amount ?? 0,
    category_id: p.category_id ?? '', asset_id: p.asset_id ?? '', content: p.content ?? '', note: '',
    from_asset_id: p.from_asset_id ?? '', to_asset_id: p.to_asset_id ?? '', fee: p.fee ?? 0, created_at: '',
  }
}
const cat = (id: string, type: Category['type'], budgetExcluded = false): Category =>
  ({ id, type, name: id, icon: '📦', order: 0, visible: true, is_system: false, essentiality: 'wants', budget_excluded: budgetExcluded, default_asset_id: '' })

function baseInput(over: Partial<MonthlyReportInput>): MonthlyReportInput {
  return {
    year: 2026, month: 3, monthStartDay: 1,
    transactions: [], previousTransactions: [], previousPreviousTransactions: [],
    annualTransactions: [], laterTransactions: [],
    categories: [], budgets: [], assets: [], savingsGoals: [], wishlist: [], recurringTransactions: [],
    ...over,
  }
}

// ════ 항목 ① §0.1b: asset(잔액 조정) 거래는 저축률(savingsNetChange)에서 제외 ════
console.log('§0.1b asset 거래 저축률 제외')
{
  const cash = asset({ id: 'cash', group_type: 'cash', balance: 0 })
  const sav = asset({ id: 'sav', group_type: 'savings', savings_tracking: true, balance: 0 })
  const cats = [cat('inc', 'income')]

  // (1) income 100만 + 저축자산에 asset 잔액조정 +50만 → asset 제외이므로 저축률 0%
  const r1 = buildMonthlyReport(baseInput({
    assets: [cash, sav], categories: cats,
    transactions: [
      tx({ type: 'income', amount: 1_000_000, asset_id: 'cash', category_id: 'inc' }),
      tx({ type: 'asset', amount: 500_000, asset_id: 'sav', content: '잔액 조정' }),
    ],
  }))
  check('asset 잔액조정은 저축률에 미반영 → 0%', r1.summary.savingsRate === 0, r1.summary.savingsRate)

  // (2) income 100만 + cash→sav 이체 20만 → transfer 적립은 여전히 반영 → 20%
  const r2 = buildMonthlyReport(baseInput({
    assets: [cash, sav], categories: cats,
    transactions: [
      tx({ type: 'income', amount: 1_000_000, asset_id: 'cash', category_id: 'inc' }),
      tx({ type: 'transfer', amount: 200_000, from_asset_id: 'cash', to_asset_id: 'sav' }),
    ],
  }))
  check('transfer 적립은 저축률 반영 유지 → 20%', r2.summary.savingsRate === 20, r2.summary.savingsRate)
}

// ════ 항목 ② §5a: 비상자금 분자 = 유동자산(현금+은행+저축)만 ════
console.log('§5a 비상자금 유동자산 분자')
{
  const cash = asset({ id: 'cash', group_type: 'cash', balance: 6_000_000 })
  const inv = asset({ id: 'inv', group_type: 'investment', balance: 6_000_000 }) // 비유동
  const r = buildMonthlyReport(baseInput({
    assets: [cash, inv], categories: [cat('exp', 'expense')],
    transactions: [tx({ type: 'expense', amount: 1_000_000, asset_id: 'cash', category_id: 'exp' })],
  }))
  // 유동 600만 / 3개월평균지출 100만 = 6.0개월 (구버전이면 전체 1200만/100만 = 12)
  const ef = r.healthMetrics.find(m => m.key === 'emergencyFund')
  check('비상자금 = 유동자산만(600만)/지출100만 = 6개월', ef?.value === 6, ef?.value)
}

// ════ 항목 ③ §1.6: 순자산 증감 = 시점차(이달말−전월말), 수지 근사와 다름 ════
console.log('§1.6 순자산 증감 시점차')
{
  // 현재 상태(이번 달 거래 반영 후): bank 90만, loan -50만.
  const bank = asset({ id: 'bank', group_type: 'bank', balance: 900_000 })
  const loan = asset({ id: 'loan', group_type: 'loan', balance: -500_000 })
  // 이번 달: 대출상환 12만(원금10만+이자2만), bank→loan
  const r = buildMonthlyReport(baseInput({
    assets: [bank, loan],
    transactions: [tx({ type: 'loan_repayment', amount: 120_000, fee: 20_000, from_asset_id: 'bank', to_asset_id: 'loan' })],
  }))
  // 이달말 순자산 = 90만 − 50만 = 40만
  check('netWorth(이달말) = 40만', r.summary.netWorth === 400_000, r.summary.netWorth)
  // 수지 = 0 − 유출12만 = -12만 (원금상환 전액 유출 포함, §0.1a)
  check('balance(수지) = -12만', r.summary.balance === -120_000, r.summary.balance)
  // 순자산 증감 = 시점차 = -2만 (이자분만 실제 감소, 원금은 부채감소로 보존) ≠ 수지(-12만)
  check('netWorthChange(시점차) = -2만 (이자만)', r.summary.netWorthChange === -20_000, r.summary.netWorthChange)
}

// ════ 항목 ④ §3: 부채 전략에 card·마통 포함, 상환=부채자산 이체 ════
console.log('§3 부채 전략 card·마통 확장')
{
  const bank = asset({ id: 'bank', group_type: 'bank', balance: 1_000_000 })
  const card = asset({ id: 'card', group_type: 'card', balance: -300_000 })       // 카드 부채 30만
  const mtong = asset({ id: 'mtong', group_type: 'minus_account', balance: -50_000 }) // 마통 5만
  const r = buildMonthlyReport(baseInput({
    assets: [bank, card, mtong],
    // 카드로 10만 상환(이체)
    transactions: [tx({ type: 'transfer', amount: 100_000, from_asset_id: 'bank', to_asset_id: 'card' })],
  }))
  const cardRow = r.debtStrategy.loans.find(l => l.assetId === 'card')
  const mtongRow = r.debtStrategy.loans.find(l => l.assetId === 'mtong')
  check('card가 부채 전략에 포함', !!cardRow, r.debtStrategy.loans.map(l => l.assetId))
  check('마통이 부채 전략에 포함', !!mtongRow, r.debtStrategy.loans.map(l => l.assetId))
  check('card balance = 30만(절댓값)', cardRow?.balance === 300_000, cardRow?.balance)
  check('card paidThisMonth = 이체 10만', cardRow?.paidThisMonth === 100_000, cardRow?.paidThisMonth)
  check('card interestThisMonth = 0(이자모델 없음)', cardRow?.interestThisMonth === 0, cardRow?.interestThisMonth)
  check('payoffStatus = not_configured(월상환 없음)', cardRow?.payoffStatus === 'not_configured', cardRow?.payoffStatus)
}

// ════ 항목 ⑤ §4: 목표별 페이스 = 연결 자산 순변동 잔여액 비중 안분 ════
console.log('§4 저축 목표 목표별 페이스')
{
  const cash = asset({ id: 'cash', group_type: 'cash', balance: 0 })
  const sav = asset({ id: 'sav', group_type: 'savings', balance: 0 })
  const r = buildMonthlyReport(baseInput({
    assets: [cash, sav],
    transactions: [tx({ type: 'transfer', amount: 300_000, from_asset_id: 'cash', to_asset_id: 'sav' })],
    savingsGoals: [
      { id: 'A', name: 'A', target_amount: 1_000_000, current_amount: 0, target_date: '2026-05-31', asset_id: 'sav', memo: '', created_at: '' },
      { id: 'B', name: 'B', target_amount: 1_000_000, current_amount: 600_000, target_date: '2026-05-31', asset_id: 'sav', memo: '', created_at: '' },
    ],
  }))
  const A = r.savingsSummary.goals.find(g => g.id === 'A')!
  const B = r.savingsSummary.goals.find(g => g.id === 'B')!
  // 자산 페이스 30만을 잔여액 100만:40만 = 1,400,000 분모로 안분 → A 214,286 / B 85,714 (합 30만)
  const paceA = Math.round((A.paceRatio ?? 0) * (A.requiredMonthlySavings ?? 0))
  const paceB = Math.round((B.paceRatio ?? 0) * (B.requiredMonthlySavings ?? 0))
  check('목표A 페이스 ≈ 214,286 (잔여 100만 비중)', Math.abs(paceA - 214_286) <= 1, paceA)
  check('목표B 페이스 ≈ 85,714 (잔여 40만 비중)', Math.abs(paceB - 85_714) <= 1, paceB)
  check('두 목표 페이스 합 = 자산 페이스 30만', Math.abs(paceA + paceB - 300_000) <= 1, paceA + paceB)
}

// ════ 항목 ⑥ §7: 연간 전망 과거=실제 / 미래=완납추정 투영 ════
console.log('§7 연간 전망 대출상환')
{
  // 보고월 6월. 대출 잔액 10만, 월상환 6만, 무이자 → 완납 2개월(7·8월), 9월부터 0.
  const loan = asset({ id: 'loan', group_type: 'loan', balance: -100_000, monthly_payment: 60_000, interest_rate: 0 })
  const r = buildMonthlyReport(baseInput({
    year: 2026, month: 6,
    assets: [loan],
    annualTransactions: [tx({ type: 'loan_repayment', date: '2026-03-15', amount: 50_000, from_asset_id: 'bank', to_asset_id: 'loan' })],
  }))
  const m = (mon: number) => r.annualOutlook[mon - 1].loanPayments
  check('3월(과거)=실제 상환 5만', m(3) === 50_000, m(3))
  check('7월(미래 offset1)=투영 6만', m(7) === 60_000, m(7))
  check('8월(미래 offset2)=투영 6만', m(8) === 60_000, m(8))
  check('9월(완납 후)=0', m(9) === 0, m(9))
  check('4월(과거·무거래)=실제 0', m(4) === 0, m(4))
}

// 이자만 낸 달에는 원금 완납을 새로 기록하지 않는다.
{
  const loan = asset({ id: 'paid', group_type: 'loan', balance: 0 })
  const row = (amount: number) => buildMonthlyReport(baseInput({
    assets: [loan], transactions: [tx({ type: 'loan_repayment', amount, fee: 500, to_asset_id: loan.id })],
  })).debtStrategy.loans[0]
  check('이자만 납부한 달은 완납 월로 표시하지 않음', row(500).paidOffThisMonth === false)
  check('마지막 원금을 낸 달은 완납 월로 표시', row(1500).paidOffThisMonth === true)
}

// ════ AI 생성 결과 저장 전 검증 (lib/ai-report.ts validateGeneratedReport) ════
console.log('AI 생성 결과 검증 게이트')
{
  const longBody = '## 종합 진단\n'.padEnd(300, '내용 ')
  // 완납 대출 없는 보고서 (loans 비어 있음)
  const noPayoff = buildMonthlyReport(baseInput({ year: 2026, month: 6 }))
  check('완납 대출 없음(테스트 전제)', noPayoff.debtStrategy.loans.every(l => !l.paidOffThisMonth), noPayoff.debtStrategy.loans.length)

  check('빈 응답 → ok=false', validateGeneratedReport('', noPayoff).ok === false)
  check('오류 메시지 → ok=false', validateGeneratedReport('오류가 발생했습니다: 503', noPayoff).ok === false)
  check('너무 짧음 → ok=false', validateGeneratedReport('짧은 응답', noPayoff).ok === false)
  check('정상 본문 → ok=true', validateGeneratedReport(longBody, noPayoff).ok === true)

  const leaked = validateGeneratedReport(longBody + '\nactualOutflow는 큽니다 debtServiceRatio 참고', noPayoff)
  check('영문 키 누출 → ok=true + issue 기록', leaked.ok === true && leaked.issues.some(i => i.includes('영문 JSON 키')), leaked.issues)

  const falseClaim = validateGeneratedReport(longBody + '\n국민카드 대출을 이번 달에 완납했습니다.', noPayoff)
  check('완납 대출 없는데 "이번 달 완납" → issue 기록', falseClaim.issues.some(i => i.includes('완납')), falseClaim.issues)
}

// ════ 항목 ⑦ §5d: 예산 비대상 카테고리는 budgetUsageRate 분자·분모에서 제외 ════
console.log('§5d 예산 비대상 budgetUsageRate 제외')
{
  // food(일반) 예산 50만·지출 40만, gyeong(예산 비대상) 지출 30만.
  // 분자=trackedExpense=40만(food만), 분모=totalBudget=50만 → 80%. (비대상 제외 안 하면 70만/50만=140%)
  const r = buildMonthlyReport(baseInput({
    categories: [cat('food', 'expense'), cat('gyeong', 'expense', true)],
    budgets: [{ year: 2026, month: 3, category_id: 'food', amount: 500_000 }],
    transactions: [
      tx({ type: 'expense', amount: 400_000, asset_id: 'cash', category_id: 'food' }),
      tx({ type: 'expense', amount: 300_000, asset_id: 'cash', category_id: 'gyeong' }),
    ],
  }))
  const bur = r.healthMetrics.find(m => m.key === 'budgetUsageRate')
  check('비대상 제외 후 소진율 = 40만/50만 = 80%', bur?.value === 80, bur?.value)
  const gyeongRow = r.categoryAnalysis.find(row => row.categoryId === 'gyeong')
  check('비대상 카테고리도 categoryAnalysis 행에는 등장', gyeongRow?.amount === 300_000, gyeongRow?.amount)
  check('비대상 카테고리 budget=0·budgetRate=null', gyeongRow?.budget === 0 && gyeongRow?.budgetRate === null, gyeongRow)
}

// ════ 항목 ⑧ §9: 고금리 추가상환 시뮬레이션도 시점 복원 잔액 사용 (LF4) ════
console.log('§9 고금리 시뮬레이션 시점 잔액')
{
  // 3월 보고서. 현재 대출 잔액 -10만이지만, 4월(later)에 원금 90만 상환 → 3월 말 복원 잔액은 -100만.
  const bank = asset({ id: 'bank', group_type: 'bank', balance: 10_000_000 })          // 비상자금 10개월 → 고금리 권고 발동 조건 충족
  const inv = asset({ id: 'inv', group_type: 'investment', balance: 0 })               // later 상환 출금원(비유동 — 비상자금에 영향 없음)
  const loan = asset({ id: 'loan', group_type: 'loan', balance: -100_000, interest_rate: 10, monthly_payment: 100_000 })
  const r = buildMonthlyReport(baseInput({
    assets: [bank, inv, loan], categories: [cat('exp', 'expense')],
    transactions: [tx({ type: 'expense', amount: 1_000_000, asset_id: 'bank', category_id: 'exp' })],
    laterTransactions: [tx({ type: 'loan_repayment', date: '2026-04-10', amount: 900_000, from_asset_id: 'inv', to_asset_id: 'loan' })],
  }))
  const row = r.debtStrategy.loans.find(l => l.assetId === 'loan')
  check('3월 말 복원 잔액 = 100만', row?.balance === 1_000_000, row?.balance)
  const base = estimateLoanPayoff({ balance: -1_000_000, annualInterestRate: 10, monthlyPayment: 100_000, paymentDay: 0, fromDate: '2026-03-01' })
  const sim = estimateLoanPayoff({ balance: -1_000_000, annualInterestRate: 10, monthlyPayment: 200_000, paymentDay: 0, fromDate: '2026-03-01' })
  const saved = (base.estimatedMonths ?? 0) - (sim.estimatedMonths ?? 0)
  const rec = r.recommendations.find(item => item.id === 'loan-loan')
  // asset.balance(-10만)로 시뮬레이션하면 단축 개월이 복원 잔액 기준과 어긋난다 — metric으로 회귀 검증
  check(`권고 시뮬레이션 = 복원 잔액 기준 ${saved}개월 단축`, rec?.metric === `${saved}개월 단축`, rec?.metric)
}

// ════ 항목 ⑨ §10: cashflowTimeline mainItems = 그날 content 금액 상위 3 ════
console.log('§10 mainItems 금액 상위 3')
{
  const r = buildMonthlyReport(baseInput({
    assets: [asset({ id: 'cash', group_type: 'cash' })], categories: [cat('exp', 'expense')],
    transactions: [
      tx({ type: 'expense', amount: 5_000, asset_id: 'cash', category_id: 'exp', content: 'small', date: '2026-03-10' }),
      tx({ type: 'expense', amount: 30_000, asset_id: 'cash', category_id: 'exp', content: 'big', date: '2026-03-10' }),
      tx({ type: 'expense', amount: 10_000, asset_id: 'cash', category_id: 'exp', content: 'mid', date: '2026-03-10' }),
      tx({ type: 'expense', amount: 1_000, asset_id: 'cash', category_id: 'exp', content: 'tiny', date: '2026-03-10' }),
    ],
  }))
  const day = r.cashflowTimeline.find(row => row.date === '2026-03-10')
  check('mainItems = 금액 내림차순 상위 3', JSON.stringify(day?.mainItems) === JSON.stringify(['big', 'mid', 'small']), day?.mainItems)
}

console.log('저축 목표 회계월과 다음 달 지출 전망')
{
  const goal = { id: 'g', name: 'g', target_amount: 1000, current_amount: 100, target_date: '2026-01-24', asset_id: '', memo: '', created_at: '' }
  const recurring = { ...tx({ type: 'loan_repayment', to_asset_id: 'loan', amount: 100 }), revision: 0, day_of_month: 1, enabled: true, last_applied_month: '' }
  const input = baseInput({
    year: 2025, month: 12, monthStartDay: 25,
    assets: [asset({ id: 'sav', group_type: 'savings', savings_tracking: true }), asset({ id: 'loan', group_type: 'loan', balance: 0, monthly_payment: 100 })],
    transactions: [
      tx({ date: '2026-01-01', type: 'income', amount: 1000, asset_id: 'sav' }),
      tx({ date: '2026-01-02', type: 'loan_repayment', amount: 100, fee: 10, from_asset_id: 'sav', to_asset_id: 'loan' }),
    ],
    recurringTransactions: [recurring],
    savingsGoals: [goal, { ...goal, id: 'g2', target_date: '2026-01-25' }],
    wishlist: [false, true].map(done => ({
      id: String(done), name: 'wish', type: 'wish' as const, price: 200, priority: 2 as const, target_date: '2026-01-25', is_done: done, revision: 0, memo: '', created_at: '',
    })),
  })
  const report = buildMonthlyReport(input)
  check('저축 계좌에서 나간 대출 상환은 이자 포함 차감', report.summary.savingsRate === 90 && report.savingsSummary.avgMonthlySavings === 900)
  check('같은 회계월 목표는 잔여 전액 필요', report.savingsSummary.goals[0].requiredMonthlySavings === 900)
  check('다음 회계월 목표는 두 달에 안분', report.savingsSummary.goals[1].requiredMonthlySavings === 450)
  check('완납한 대출은 다음 달 상환 예정액에서 제외', report.nextMonthForecast.loanPayments === 0 && report.nextMonthForecast.recurringOutflow === 0)
  check('미완료 위시만 다음 달에 반영', report.nextMonthForecast.wishlistEvents === 200 && report.nextMonthForecast.totalPlannedOutflow === 200)
  const earlier = buildMonthlyReport({ ...input, laterTransactions: [tx({ type: 'loan_repayment', date: '2026-02-01', amount: 100, to_asset_id: 'loan' })] })
  check('보고월 이후 완납 대출은 당시의 상환 예정액 유지', earlier.nextMonthForecast.loanPayments === 100)
}

console.log('예산과 반복 거래 중복 및 누락 방지')
{
  const recurring = (p: Partial<Transaction>) => ({
    ...tx(p), revision: 0, day_of_month: 3, enabled: true, last_applied_month: '',
  })
  const r = buildMonthlyReport(baseInput({
    categories: [cat('food', 'expense'), cat('gift', 'expense', true), { ...cat('old', 'expense'), visible: false }],
    budgets: ['food', 'gift', 'old'].map(category_id => ({ year: 2026, month: 2, category_id, amount: 100 })),
    transactions: ['food', 'gift', 'old', ''].map(category_id => tx({ amount: 80, category_id })),
    assets: [
      asset({ id: 'a', group_type: 'loan', balance: -500, monthly_payment: 100 }),
      asset({ id: 'b', group_type: 'loan', balance: -500 }),
    ],
    recurringTransactions: [
      recurring({ amount: 60, category_id: 'food' }),
      recurring({ amount: 70, category_id: 'gift' }),
      recurring({ type: 'loan_repayment', amount: 30, to_asset_id: 'a' }),
      recurring({ type: 'loan_repayment', amount: 50, to_asset_id: 'b' }),
    ],
  }))
  const forecast = r.nextMonthForecast
  check('숨김·비대상·미분류를 포함한 전체 소비 유지', r.summary.expense === 320)
  check('예산 탭과 동일한 지출 및 이월 기준 적용', r.healthMetrics.find(m => m.key === 'budgetUsageRate')?.value === 80)
  check('비대상 과거 예산 제외', r.categoryAnalysis.filter(c => c.budget > 0).length === 1 && forecast.budgetedExpense === 100)
  check('예산으로 충당되지 않는 다른 분류의 반복 지출 포함', forecast.plannedExpense === 170)
  check('대출별로 중복만 차감하고 다른 대출 상환도 반영', forecast.loanPayments === 150 && r.annualOutlook[3].loanPayments === 150)
  check('예상 지출 상세 합계와 총액 일치', forecast.totalPlannedOutflow === 320 && forecast.items.reduce((n, i) => n + i.amount, 0) === 320)
}

console.log('20차 저축·상환 및 잔액 비교')
{
  const savingsLoan = asset({ id: 'loan', group_type: 'loan', savings_tracking: true, balance: -500_000 })
  const bank = asset({ id: 'bank', balance: 880_000 })
  const salary = tx({ type: 'income', amount: 1_000_000, asset_id: 'other' })
  const payment = tx({ type: 'loan_repayment', amount: 120_000, fee: 20_000, from_asset_id: 'bank', to_asset_id: 'loan' })
  const make = (both: boolean, amount = 120_000) => buildMonthlyReport(baseInput({
    transactions: [salary, { ...payment, amount }], assets: [{ ...bank, savings_tracking: both }, savingsLoan],
  }))
  check('저축 추적 대출에는 원금만 적립', make(false).summary.savingsRate === 10, make(false).summary.savingsRate)
  check('상환 양쪽 계좌 추적 시 이자만 순감소', make(true).savingsSummary.avgMonthlySavings === -20_000, make(true).savingsSummary.avgMonthlySavings)
  check('이자만 낸 경우 대출 원금 변동 없음', make(false, 20_000).summary.savingsRate === 0)
  const unknown = buildMonthlyReport(baseInput({
    transactions: [payment, tx({ type: 'expense', asset_id: 'bank', amount: 50_000 })],
    assets: [{ ...bank, balance_date: '2026-04-01' }, { ...savingsLoan, balance_date: '2026-04-01', balance: 0 }],
  }))
  const { summary, debtStrategy } = unknown
  check('기준일 이전에는 현재 잔액을 대신 쓰지 않음', summary.pointInTimeUncertain && summary.totalAssets === null && summary.totalDebt === null && summary.netWorth === null && summary.netWorthChange === null, summary)
  check('복원 불가 시 상환 실적은 유지하고 완납 판정 보류', debtStrategy.loans[0].balance === null && debtStrategy.totalBalance === null && !debtStrategy.loans[0].paidOffThisMonth && debtStrategy.loans[0].payoffStatus === 'unknown' && debtStrategy.paidThisMonth === 120_000)
  check('복원 불가 시 비상자금·부채 비율 판정 보류', unknown.healthMetrics.filter(m => ['emergencyFund', 'debtRatio'].includes(m.key)).every(m => m.value === null && m.level === 'none'))
  check('과거 잔액 불확실 시 순자산·비상금 조언 제외', !unknown.insights.strengths.some(i => /순자산|비상금/.test(i.title)) && !unknown.recommendations.some(r => r.id.startsWith('emergency')))
  const current = buildMonthlyReport(baseInput({
    transactions: [tx({ type: 'expense', amount: 50_000, asset_id: 'bank' })],
    assets: [{ ...bank, balance_date: '2026-03-31' }, { ...savingsLoan, visible: false, balance_date: '2026-04-01' }],
  }))
  check('보고월 말 잔액은 확정되나 전월 말 미산출이면 월 변동만 보류', !current.summary.pointInTimeUncertain && current.summary.netWorth === bank.balance && current.summary.netWorthChange === null)
  check('숨긴 대출은 관리 잔액과 별도로 불확실성 처리', current.debtStrategy.totalBalance === null && current.summary.totalDebt === 0)
}

console.log('20차 빈 달과 회계월 경계')
{
  const empty = buildMonthlyReport(baseInput({
    categories: [cat('food', 'expense')], budgets: [{ year: 2026, month: 1, category_id: 'food', amount: 500 }],
  }))
  check('전월이 0원이면 0원 유지도 비교 불가', empty.summary.incomeChangeRate === null && empty.summary.expenseChangeRate === null)
  check('빈 달 실제 수지 0, 미래 전망에만 예산 반영', empty.annualOutlook[0].expectedBalance === 0 && empty.annualOutlook[2].expectedBalance === 0 && empty.annualOutlook[3].expectedBalance === -500)
  const items = ['2025-12-25', '2026-01-01', '2026-01-03'].map(date => tx({ date, amount: 350, content: '동일 항목' }))
  const period = { year: 2025, month: 12, monthStartDay: 25 }
  const single = buildMonthlyReport(baseInput({ ...period, transactions: items }))
  check('같은 회계월의 3회 결제를 정기 지출로 오인하지 않음', single.anomalies.newRecurring.length === 0)
  check('전월 0원과 비교월 없는 평균은 증감률 미산출', single.summary.expenseChangeRate === null && single.summary.expenseVs3mRate === null && single.categoryAnalysis[0].vsAvg3mRate === null)
  const split = buildMonthlyReport(baseInput({
    ...period, transactions: [items[0], { ...items[0], date: '2025-12-26' }],
    previousTransactions: [{ ...items[0], date: '2025-12-24' }],
  }))
  check('같은 달력 월이어도 회계월이 나뉘면 정기 지출 후보', split.anomalies.newRecurring.length === 1)
}

{
  const categories = [cat('food', 'expense'), cat('books', 'expense'), cat('other', 'expense')]
  const transactions = [tx({ category_id: 'food', amount: 100 }), tx({ category_id: 'other', amount: 50 })]
  const zero = buildMonthlyReport(baseInput({
    categories, transactions, budgets: [{ year: 2026, month: 2, category_id: 'food', amount: 0 }],
  }))
  const [food, other] = zero.categoryAnalysis
  check('이월된 0원 예산만 초과 처리', food.hasBudget && food.overBudget && !other.hasBudget && !other.overBudget)
  check('0원 예산은 소진율 미산출, 초과액은 원화로 표시', food.budgetRate === null &&
    zero.healthMetrics.find(m => m.key === 'budgetUsageRate')?.value === null &&
    zero.recommendations.some(r => r.id === 'budget-over' && r.metric === '100원'))
  const over = buildMonthlyReport(baseInput({
    categories, transactions, budgets: [{ year: 2026, month: 3, category_id: 'food', amount: 100 }],
  }))
  check('개별 예산을 지켜도 합계 초과 시 준수 문구 숨김', over.healthMetrics.find(m => m.key === 'budgetUsageRate')?.value === 150 &&
    !over.insights.strengths.some(s => s.title === '예산 모두 준수'))
}

console.log('저축 목표별 달성액, 기한, 연결 계좌')
{
  const a = asset({ id: 'sav', group_type: 'savings', savings_tracking: true })
  const b = asset({ ...a, id: 'second', visible: false })
  const goal = { id: 'g', name: '교육', target_amount: 100000, current_amount: 50000, target_date: '2025-01-25', asset_id: 'sav', memo: '', created_at: '' }
  const done = { ...goal, id: 'done', name: '여행', current_amount: 150000, target_date: '2024-12-01' }
  const input = baseInput({
    year: 2024, month: 12, monthStartDay: 25,
    assets: [a, b], savingsGoals: [done, goal],
    transactions: [tx({ date: '2025-01-05', type: 'income', asset_id: 'sav', amount: 36000 }),
      tx({ date: '2025-01-06', type: 'income', asset_id: 'second', amount: 9000 })],
  })
  const totals = buildMonthlyReport(input).savingsSummary
  const [over, under] = totals.goals
  check('초과액을 다른 목표에 배정하지 않고 실제 합계 보존', totals.progress === 75 && totals.totalCurrent === 200000 &&
    totals.totalTarget === 200000 && totals.totalExcess === 50000 && totals.totalRemaining === 50000, totals)
  check('초과 달성은 100%와 초과액, 기한이 지나도 달성 유지', over.status === 'achieved' && over.progress === 100 &&
    over.excessAmount === 50000 && over.remainingAmount === 0 && over.simulationHint === null, over)
  check('남은 목표만 연결 계좌의 순증감액 배분', under.monthlyPace === 36000 && under.requiredMonthlySavings === 25000 && under.status === 'on_track')
  const edited = { ...goal, target_amount: 200000, target_date: '2025-02-25', asset_id: b.id }
  const changed = buildMonthlyReport({ ...input, savingsGoals: [done, edited] })
  const g = changed.savingsSummary.goals[1]
  check('집계 제외 계좌로 변경 시 수기 입력액 보존, 개별 저축 속도 갱신', g.progress === 25 && g.currentAmount === 50000 &&
    g.monthlyPace === 9000 && g.requiredMonthlySavings === 50000 && g.remainingAmount === 150000 && g.status === 'behind', g)
  check('저축 안내는 목표별 속도 기준', changed.insights.actions.some(row => row.title.includes('교육') && row.detail?.includes('9,000원')))
  const one = (overrides: Partial<typeof goal>) => buildMonthlyReport({ ...input, savingsGoals: [{ ...goal, ...overrides }] }).savingsSummary.goals[0]
  const overdue = one({ target_date: '2025-01-23', current_amount: 99999 })
  check('지난 기한에는 달성 가능 안내를 생략하고 1원 부족 시 99%', overdue.progress === 99 && overdue.status === 'overdue' &&
    overdue.requiredMonthlySavings === null && overdue.simulationHint === null && overdue.remainingAmount === 1, overdue)
  const onDay = one({ target_date: '2025-01-24' })
  check('회계월 마지막 날 기한은 포함', onDay.requiredMonthlySavings === 50000 && onDay.status === 'at_risk')
  const exact = one({ current_amount: 100000 })
  check('정확히 달성하면 잔여와 초과 모두 0', exact.progress === 100 && exact.remainingAmount === 0 && exact.excessAmount === 0)
  const unlinked = one({ target_date: '', asset_id: '' })
  check('기한과 연결 해제 시 전체 평균 사용', unlinked.status === 'no_deadline' && unlinked.requiredMonthlySavings === null && unlinked.monthlyPace === 45000)
  for (const type of ['income', 'expense'] as const) {
    const shared = buildMonthlyReport({ ...input, transactions: [tx({ type, asset_id: 'sav', amount: 1 })],
      savingsGoals: [goal, { ...goal, id: 'g2' }, { ...goal, id: 'g3' }] }).savingsSummary
    check('공유 계좌 ' + type + ' 1원 배분 합계 보존', shared.goals.reduce((v, x) => v + x.monthlyPace, 0) === shared.avgMonthlySavings)
  }
}

console.log(`\n결과: ${pass} pass / ${fail} fail`)
process.exit(fail === 0 ? 0 : 1)
