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
  const period = { year: 2024, month: 1, monthStartDay: 25 }
  const request = (method: string, body?: unknown, query = 'year=2024&month=1&monthStartDay=25') =>
    new NextRequest('http://localhost/api/report?' + query, {
      method, body: JSON.stringify(body),
      headers: { authorization: 'Bearer ' + process.env.WORK_MCP_TOKEN, Accept: 'application/x-ndjson' },
    })
  const read = async () => (await GET(request('GET'))).json()
  const run = async () => (await (await generate(request('POST', period))).text()).trim().split('\n').map(line => JSON.parse(line))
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
          return { stream: (async function* () {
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
    assert.ok(prompt.endsWith(JSON.stringify(monthly)))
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
    console.log('AI report checks passed')
  } finally {
    globalThis.fetch = fetch
    Object.defineProperty(GoogleGenerativeAI.prototype, 'getGenerativeModel', { value: original, configurable: true, writable: true })
    db.close()
    await rm(dir, { recursive: true, force: true })
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
