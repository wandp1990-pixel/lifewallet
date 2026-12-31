import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NextRequest } from 'next/server'
import { GoogleGenerativeAI } from '@google/generative-ai'

async function main() {
  const dir = await mkdtemp(join(tmpdir(), 'lifewallet-report-'))
  process.env.TURSO_DATABASE_URL = `file:${join(dir, 'test.db')}`
  delete process.env.TURSO_AUTH_TOKEN
  process.env.WORK_MCP_TOKEN = 'local-fixture-only-owner-token-with-32-chars'
  process.env.GEMINI_API_KEY = 'fixture-only'
  const { default: db, initDb } = await import('../lib/db')
  const { GET: report } = await import('../app/api/report/route')
  const { GET, PUT, DELETE } = await import('../app/api/report/ai/route')
  const { POST: generate } = await import('../app/api/report/ai/generate/route')
  const { shareableReport } = await import('../lib/report-share')
  const period = { year: 2024, month: 1, monthStartDay: 25 }
  const request = (method: string, body?: unknown, query = 'year=2024&month=1&monthStartDay=25') =>
    new NextRequest('http://localhost/api/report?' + query, {
      method, body: JSON.stringify(body),
      headers: { authorization: 'Bearer ' + process.env.WORK_MCP_TOKEN, Accept: 'application/x-ndjson' },
    })
  const read = async () => (await GET(request('GET'))).json()
  const run = async (body = period) => (await (await generate(request('POST', body))).text()).trim().split('\n').map(line => JSON.parse(line))
  const original = GoogleGenerativeAI.prototype.getGenerativeModel
  const fetch = globalThis.fetch
  let text = 'too short'
  let prompt = ''
  let instructions = ''
  let calls = 0
  try {
    globalThis.fetch = async () => { throw new Error('Network disabled') }
    Object.defineProperty(GoogleGenerativeAI.prototype, 'getGenerativeModel', {
      configurable: true,
      value: ({ systemInstruction }: { systemInstruction: string }) => ({
        generateContentStream(input: string) {
          instructions = systemInstruction
          prompt = input
          calls++
          return { response: Promise.resolve(), stream: (async function* () {
            yield { text: () => text }
            if (calls === 1) throw new Error('503')
          })() }
        },
      }),
    })
    await initDb()
    await db.execute("INSERT INTO assets (id,group_type,name,balance) VALUES ('a','bank','fixture',1100)")
    await db.execute(`INSERT INTO transactions(id,date,type,amount,asset_id) VALUES
      ('m2','2023-11-25','income',10,'a'), ('m1','2024-01-24','income',40,'a'),
      ('first','2024-01-25','income',80,'a'), ('last','2024-02-24','income',20,'a'),
      ('later','2024-02-25','income',350,'a')`)
    await db.execute("INSERT INTO ledger_balance_effects VALUES ('later','a',0)")
    const monthly = await (await report(request('GET'))).json()
    assert.equal(monthly.summary.income, 100)
    assert.equal(monthly.summary.income3mAvg, 50)
    for (const query of ['year=0', 'year=bad', 'month=1.5', 'month=1&month=2', 'monthStartDay=29']) {
      assert.equal((await report(request('GET', undefined, query))).status, 400)
    }
    assert.equal((await DELETE(request('DELETE', undefined, 'month=1'))).status, 400)
    for (const bad of [null, { ...period, year: true }, { ...period, monthStartDay: 0 }]) {
      assert.equal((await generate(request('POST', bad))).status, 400)
    }
    assert.equal(calls, 0)
    assert.equal((await PUT(request('PUT', { ...period, content: '  ' }))).status, 400)
    const manual = await (await PUT(request('PUT', { ...period, content: 'manual' }))).json()
    assert.equal(manual.content, 'manual')
    const events = await run()
    assert.ok(events.some(event => event.reset))
    assert.ok(events.at(-1).error)
    assert.ok(prompt.endsWith(JSON.stringify(shareableReport(monthly))))
    assert.match(instructions, /expense \+ loanRepayment \+ transferFees/)
    assert.match(instructions, /monthlyInterestEstimate/)
    assert.match(instructions, /산출 불가/)
    assert.deepEqual(await read(), manual)
    text = '합성 데이터 테스트\n'.repeat(30)
    await db.execute(`CREATE TRIGGER reject_save BEFORE INSERT ON ai_reports
      BEGIN SELECT RAISE(ABORT, '503'); END`)
    const before = calls
    assert.ok((await run()).at(-1).error)
    assert.equal(calls, before + 1)
    assert.deepEqual(await read(), manual)
    await db.execute('DROP TRIGGER reject_save')
    const saved = (await run()).at(-1).saved
    assert.equal(saved.content, text)
    assert.deepEqual(await read(), saved)
    assert.equal(await (await GET(request('GET', undefined, 'year=2024&month=2'))).json(), null)
    assert.equal((await DELETE(request('DELETE'))).status, 200)
    assert.equal(await read(), null)
    assert.equal(monthly.summary.netWorth, 1100)

    // Gemini and the copy button get amounts and the names of accounts, categories, loans
    // and goals. What a transaction, wish or memo says and internal IDs stay in the app.
    await db.executeMultiple(`
      INSERT INTO assets (id,group_type,name,balance,target_balance_enabled,target_balance) VALUES ('hidden-bank','bank','공개계좌',5000000,1,9000000);
      INSERT INTO assets (id,group_type,name,balance,interest_rate,monthly_payment,payment_day) VALUES ('hidden-loan','loan','공개대출',-1000000,9,100000,5);
      INSERT INTO categories (id,type,name,icon) VALUES ('hidden-food','expense','공개분류','🍚'), ('hidden-pay','income','급여','💰');
      INSERT INTO budgets VALUES (2025,5,'hidden-food',1000);
      INSERT INTO savings_goals (id,name,target_amount,current_amount,target_date,memo) VALUES ('hidden-goal','공개목표',1000000,100000,'2025-12-31','비밀 메모');
      INSERT INTO wishlist (id,type,name,price,target_date,memo) VALUES ('hidden-wish','wish','비밀 위시',70000,'2025-06-10','비밀 메모'), ('hidden-event','event','비밀 행사',80000,'2025-08-10','');
      INSERT INTO recurring_transactions (id,type,amount,category_id,asset_id,content,note) VALUES ('hidden-rule','expense',33000,'hidden-food','hidden-bank','비밀 구독','비밀 메모');
      INSERT INTO transactions (id,date,type,category_id,asset_id,to_asset_id,content,amount,fee,note) VALUES
        ('hidden-1','2025-05-01','income','hidden-pay','hidden-bank','','비밀 급여',3000000,0,'비밀 메모'),
        ('hidden-2','2025-05-02','expense','hidden-food','hidden-bank','','비밀 전월 카드값',300000,0,''),
        ('hidden-3','2025-05-20','expense','hidden-food','hidden-bank','','비밀 4월 관리비',200000,0,''),
        ('hidden-4','2025-05-21','expense','hidden-food','hidden-bank','','비밀 5월 여행',150000,0,''),
        ('hidden-5','2025-05-05','loan_repayment','','hidden-bank','hidden-loan','비밀 상환',100000,7000,''),
        ('hidden-6','2025-03-07','expense','hidden-food','hidden-bank','','비밀 새 정기',11000,0,''),
        ('hidden-7','2025-04-07','expense','hidden-food','hidden-bank','','비밀 새 정기',11000,0,''),
        ('hidden-8','2025-05-07','expense','hidden-food','hidden-bank','','비밀 새 정기',11000,0,''),
        ('hidden-9','2025-03-08','expense','hidden-food','hidden-bank','','비밀 지난 정기',22000,0,''),
        ('hidden-10','2025-04-08','expense','hidden-food','hidden-bank','','비밀 지난 정기',22000,0,'');`)
    const full = await (await report(request('GET', undefined, 'year=2025&month=5&monthStartDay=1'))).json()
    const { anomalies } = full
    // Each of these holds private text, so an empty one would prove nothing.
    for (const part of [anomalies.largeExpenses, anomalies.newRecurring, anomalies.missingRecurring,
      full.cashflowTimeline.map((day: { mainItems: string[] }) => day.mainItems), full.nextMonthForecast.items,
      full.annualOutlook.map((month: { events: string[] }) => month.events)]) assert.match(JSON.stringify(part), /비밀/)
    assert.ok((await run({ year: 2025, month: 5, monthStartDay: 1 })).at(-1).saved)
    const sent = JSON.parse(prompt.slice(prompt.indexOf('{')))
    assert.deepEqual(sent, JSON.parse(JSON.stringify(shareableReport(full))))
    assert.doesNotMatch(prompt, /비밀|hidden/)
    for (const name of ['공개계좌', '공개대출', '공개분류', '공개목표']) assert.ok(prompt.includes(name), name)
    for (const part of ['period', 'summary', 'essentialityBreakdown']) assert.deepEqual(sent[part], full[part])
    const withNewFields = (value: unknown): unknown => Array.isArray(value) ? value.map(withNewFields)
      : value && typeof value === 'object'
        ? { ...Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, withNewFields(inner)])), added: '비밀' } : value
    assert.deepEqual(shareableReport(withNewFields(full) as typeof full), shareableReport(full), 'A new field stays in the app')
    assert.deepEqual(sent.anomalies.largeExpenses.map((item: { amount: number; previousMonthLabel: boolean }) => [item.amount, item.previousMonthLabel]),
      [[300000, true], [200000, true], [150000, false], [100000, false], [11000, false]])
    assert.doesNotMatch(instructions, /\b(title|mainItems|items|events|strengths|warnings)\b/, 'The prompt names no field that is not sent')
    const labels = (month: number, titles: string[]) => shareableReport({
      ...full, period: { ...full.period, month },
      anomalies: { ...anomalies, largeExpenses: titles.map(title => ({ ...anomalies.largeExpenses[0], title })) },
    }).anomalies.largeExpenses.map(item => item.previousMonthLabel)
    assert.deepEqual(labels(1, ['12월 관리비', '08월 카드값', '지난 달 월세', '이전달 월세']), [true, true, true, true])
    assert.deepEqual(labels(1, ['1월 장보기', '2월 여행 예약', '21월', '12개월 할부', '월세']), [false, false, false, false, false])

    // Next prints a promise that fails unnoticed. The SDK puts the broken answer in its error.
    Object.defineProperty(GoogleGenerativeAI.prototype, 'getGenerativeModel', { value: original, configurable: true, writable: true })
    const unnoticed: unknown[] = []
    const notice = (reason: unknown) => { unnoticed.push(reason) }
    process.on('unhandledRejection', notice)
    globalThis.fetch = async () => new Response('data: {"candidates":[{"content":{"parts":[{"text":"비밀 분석"}]}}]}\r\n\r\ndata: {"비밀 금액\r\n\r\n')
    const broken = await run({ year: 2025, month: 5, monthStartDay: 1 })
    await new Promise(resolve => setTimeout(resolve, 20))
    process.off('unhandledRejection', notice)
    assert.deepEqual(broken.map(event => Object.keys(event)), [['text'], ['error']])
    assert.doesNotMatch(broken[1].error, /비밀/)
    assert.deepEqual(unnoticed, [])
    console.log('AI report checks passed')
  } finally {
    globalThis.fetch = fetch
    Object.defineProperty(GoogleGenerativeAI.prototype, 'getGenerativeModel', { value: original, configurable: true, writable: true })
    db.close()
    await rm(dir, { recursive: true, force: true })
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
