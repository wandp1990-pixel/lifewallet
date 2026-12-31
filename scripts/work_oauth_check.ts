import assert from 'node:assert/strict'
import { createHash, createHmac, randomBytes } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readdir } from 'node:fs/promises'
import { mock } from 'node:test'
import { pathToFileURL } from 'node:url'
import { format } from 'node:util'

async function main() {
  const directory = await mkdtemp(join(tmpdir(), 'lifewallet-oauth-'))
  const origin = 'https://lifewallet.example'
  process.env.TURSO_DATABASE_URL = `file:${join(directory, 'auth.db')}`
  delete process.env.TURSO_AUTH_TOKEN
  process.env.WORK_MCP_ORIGIN = origin
  process.env.WORK_AUTH_SECRET = randomBytes(32).toString('hex')
  process.env.WORK_MCP_ALLOWED_EMAIL = 'owner@example.com'
  process.env.GOOGLE_CLIENT_ID = 'local-test-client'
  process.env.GOOGLE_CLIENT_SECRET = 'local-test-secret'
  process.env.WORK_MCP_TOKEN = randomBytes(32).toString('hex')
  const { getWorkAuth } = await import('../lib/work-auth')
  const { workAuthSchema } = await import('../lib/work-auth-schema')
  const { isWorkOwner } = await import('../lib/work-auth-config')
  const { default: db } = await import('../lib/db')
  const originalFetch = globalThis.fetch
  // Server logs may name an event and an error type, never a person, an address or a token.
  async function withPrivateLogs(run: () => Promise<void>) {
    const logged: string[] = []
    const consoles = (['debug', 'info', 'log', 'warn', 'error'] as const).map(level => mock.method(console, level, (...values: unknown[]) => { logged.push(format(...values)) }))
    try { await run() } finally { consoles.forEach(method => method.mock.restore()) }
    assert.ok(logged.length)
    for (const line of logged) {
      assert.match(line, /^\[(auth|db)\] /)
      assert.doesNotMatch(line, /[@/=?:]|private|select |work_auth|\w{30}/i)
    }
  }
  try {
    assert.equal(isWorkOwner('OWNER@example.com', true), true)
    assert.equal(isWorkOwner('attacker@example.com', true), false)
    assert.equal(isWorkOwner('owner@example.com', false), false)
    const { GET: authRoute } = await import('../app/api/auth/[...all]/route')
    const { GET: wellKnown } = await import('../app/.well-known/[...path]/route')
    const { GET: connect } = await import('../app/mcp-connect/[step]/route')
    const { GET: appAssets } = await import('../app/api/assets/route')
    const { POST } = await import('../app/api/mcp/route')
    const { NextRequest } = await import('next/server')
    const { register: startServer } = await import('../instrumentation')
    async function refuseWithoutDatabase() {
      const headers = { authorization: 'Bearer private', cookie: 'private=1' }
      for (const response of [
        await appAssets(new NextRequest(origin + '/api/assets', { headers })),
        await POST(new NextRequest(origin + '/api/mcp', { method: 'POST', headers })),
        await authRoute(new Request(origin + '/api/auth/get-session', { headers })),
        await wellKnown(new Request(origin + '/.well-known/oauth-authorization-server/api/auth')),
        await connect(new Request(origin + '/mcp-connect/login?private'), { params: Promise.resolve({ step: 'login' }) }),
      ]) {
        assert.equal(response.status, 503)
        assert.equal(response.headers.get('cache-control'), 'no-store')
        assert.doesNotMatch(await response.text(), /private|select|owner@/i)
      }
    }
    // The database is out of reach when the server starts.
    const outOfReach = mock.method(db, 'executeMultiple', async () => { throw new Error('SELECT private FROM work_auth_user: owner@example.com') })
    process.env.NEXT_RUNTIME = 'nodejs'
    await withPrivateLogs(async () => { await startServer(); await refuseWithoutDatabase() })
    outOfReach.mock.restore()
    // Then only the login library fails. It has a connection of its own and reads while it starts.
    await db.executeMultiple(workAuthSchema)
    await db.execute('ALTER TABLE work_auth_oauth_resource RENAME COLUMN identifier TO moved')
    await withPrivateLogs(refuseWithoutDatabase)
    await db.execute('ALTER TABLE work_auth_oauth_resource RENAME COLUMN moved TO identifier')
    // Neither failure may last.
    const auth = await getWorkAuth()
    assert.ok(auth)
    // Google's answer about the account that signs in. No request leaves this process.
    let googleAccount: Record<string, unknown> = {}
    globalThis.fetch = async (input, init) => {
      const request = input instanceof Request ? input : new Request(input, init)
      if (request.url === 'https://oauth2.googleapis.com/token') {
        const idToken = ['{"alg":"none"}', JSON.stringify(googleAccount), ''].map(part => Buffer.from(part).toString('base64url')).join('.')
        return Response.json({ access_token: 'fixture', token_type: 'Bearer', expires_in: 3600, id_token: idToken })
      }
      if (new URL(request.url).origin !== origin) throw new Error('External network forbidden in OAuth tests')
      return auth.handler(request)
    }
    const ctx = await auth.$context
    await assert.rejects(ctx.internalAdapter.createUser({ email: 'attacker@example.com', emailVerified: true, name: 'Denied' }, { method: 'oauth' }))
    await assert.rejects(ctx.internalAdapter.createUser({ email: 'owner@example.com', emailVerified: false, name: 'Unverified' }, { method: 'oauth' }))
    const request = (path: string, method = 'GET', body?: unknown, signedIn = false) => new Request(origin + path, {
      method, headers: { 'Content-Type': 'application/json', Origin: origin, ...(signedIn ? { cookie } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    const googleLogin = async (email: string, verified: boolean) => {
      googleAccount = { sub: 'google-' + email, email, email_verified: verified, name: 'private name' }
      const started = await authRoute(request('/api/auth/sign-in/social', 'POST', { provider: 'google', callbackURL: '/' }))
      const state = new URL((await started.json()).url).searchParams.get('state')
      const stateCookie = started.headers.getSetCookie().map(value => value.split(';')[0]).join('; ')
      const answer = await authRoute(new Request(origin + '/api/auth/callback/google?code=private-code&state=' + state, { headers: { cookie: stateCookie } }))
      // Only three sign-ins may start within ten seconds, which is not part of this check.
      await db.execute('DELETE FROM work_auth_rate_limit')
      return answer
    }
    const loginCookie = (response: Response) => response.headers.getSetCookie().find(value => value.startsWith(ctx.authCookies.sessionToken.name + '='))
    await withPrivateLogs(async () => {
      for (const [email, verified] of [['attacker@example.com', true], ['owner@example.com', false]] as const) {
        const denied = await googleLogin(email, verified)
        assert.equal(denied.status, 403)
        assert.equal(loginCookie(denied), undefined)
      }
    })
    assert.equal((await db.execute('SELECT * FROM work_auth_user')).rows.length, 0)
    const allowed = await googleLogin('owner@example.com', true)
    assert.equal(allowed.headers.get('location'), '/')
    assert.match(loginCookie(allowed)!, /^__Secure-.*; Max-Age=3600; Path=\/; HttpOnly; Secure; SameSite=Lax$/)
    assert.equal((await appAssets(new NextRequest(origin + '/api/assets', { headers: { cookie: loginCookie(allowed)!.split(';')[0] } }))).status, 200)
    const owner = (await ctx.internalAdapter.findUserByEmail('owner@example.com'))!.user
    assert.equal((await googleLogin('owner@example.com', true)).headers.get('location'), '/')
    for (const table of ['user', 'account']) assert.equal((await db.execute('SELECT * FROM work_auth_' + table)).rows.length, 1, 'A later login finds the same ' + table)
    // More logins of the same owner, written directly to choose when they end.
    const now = new Date()
    async function signIn(id: string, userId: string, lifetime = 3600000) {
      const token = randomBytes(32).toString('hex')
      await db.execute({ sql: 'INSERT INTO work_auth_session (id,token,userId,expiresAt,createdAt,updatedAt) VALUES (?,?,?,?,?,?)', args: [id, token, userId, new Date(Date.now() + lifetime).toISOString(), now.toISOString(), now.toISOString()] })
      return `${ctx.authCookies.sessionToken.name}=${token}.${createHmac('sha256', ctx.secret).update(token).digest('base64')}`
    }
    const cookie = await signIn('test-session', owner.id)
    assert.equal((await auth.api.getSession({ headers: new Headers({ cookie }) }))?.user.id, owner.id)
    const { initDb } = await import('../lib/db')
    await initDb()
    await db.execute("INSERT INTO assets (id,group_type,name,balance,balance_date) VALUES ('owner-bank','bank','fixture',1000,'2026-10-01')")
    // A validly signed session for another account must not reach ANY app data
    // endpoint, even when it knows an existing owner's record ID.
    await db.execute({sql:'INSERT INTO work_auth_user (id,name,email,emailVerified,createdAt,updatedAt) VALUES (?,?,?,?,?,?)',args:['attacker','Attacker','attacker@example.com',1,now.toISOString(),now.toISOString()]})
    const attackerCookie = await signIn('attacker-session', 'attacker')
    const appMethods: ((label: string, status: number, credentials: Record<string, string>) => Promise<void>)[] = []
    async function inspectRoutes(directory: string) {
      for (const entry of await readdir(directory,{withFileTypes:true})) {
        if (entry.isDirectory() && !['auth','mcp'].includes(entry.name)) await inspectRoutes(join(directory,entry.name))
        if (entry.name !== 'route.ts') continue
        const file = join(directory,entry.name)
        const module = await import(pathToFileURL(file).href)
        for (const method of ['GET','POST','PATCH','PUT','DELETE']) if (typeof module[method] === 'function') {
          const path = file.slice(join(process.cwd(),'app').length).replace('/route.ts','').replace('[id]','owner-bank')
          appMethods.push(async (label, status, credentials) => {
            const request = new NextRequest(origin+path,{method,headers:{'Content-Type':'application/json',...credentials},...(['GET','HEAD'].includes(method)?{}:{body:JSON.stringify({asset_id:'owner-bank',amount:999})})})
            const response = await module[method](request,{params:Promise.resolve({id:'owner-bank'})})
            assert.equal(response.status,status,path+' '+label+' '+method)
            assert.equal(response.headers.get('cache-control'),'no-store')
            assert.deepEqual(Object.keys(await response.json()),['error'],path+' '+label+' says nothing else')
          })
        }
      }
    }
    await inspectRoutes(join(process.cwd(),'app/api'))
    assert.ok(appMethods.length>=40)
    const refuseEverywhere = async (label: string, status: number, credentials: Record<string, string>) => {
      for (const check of appMethods) await check(label, status, credentials)
    }
    const expiredCookie = await signIn('expired-session', owner.id, -1000)
    await refuseEverywhere('anonymous', 401, {})
    await refuseEverywhere('foreign owner', 403, { cookie: attackerCookie })
    await refuseEverywhere('expired login', 401, { cookie: expiredCookie })
    await refuseEverywhere('altered login', 401, { cookie: cookie.slice(0, -4) + 'AAA=' })
    const ownAssets = await appAssets(new NextRequest(origin+'/api/assets',{headers:{cookie}}))
    assert.equal(ownAssets.status,200)
    const secondsLeft = Number(ownAssets.headers.get('ledger-session-expires-in'))
    assert.ok(secondsLeft>3500 && secondsLeft<=3600, 'The app learns when this login ends')
    assert.equal((await db.execute("SELECT balance FROM assets WHERE id='owner-bank'")).rows[0].balance,1000)
    const metadata = await auth.handler(request('/.well-known/oauth-authorization-server/api/auth'))
    assert.equal(metadata.status, 200)
    const discovery = await metadata.json()
    assert.ok(discovery.code_challenge_methods_supported.includes('S256'))
    assert.ok(discovery.scopes_supported.includes('offline_access'))
    const resource = await auth.handler(request('/.well-known/oauth-protected-resource/api/mcp'))
    assert.equal(resource.status, 200)
    assert.equal((await resource.json()).resource, origin + '/api/mcp')
    const register = await auth.handler(request('/api/auth/oauth2/register', 'POST', {
      client_name: 'OAuth integration test', redirect_uris: ['https://chatgpt.com/connector_platform_oauth_redirect'],
      token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'], scope: 'openid email offline_access ledger:read ledger:write',
    }))
    assert.equal(register.status, 201, 'DCR registration')
    const client = await register.json()
    const verifier = randomBytes(32).toString('base64url')
    const params = new URLSearchParams({ client_id: client.client_id, redirect_uri: client.redirect_uris[0], response_type: 'code', scope: 'openid email offline_access ledger:read', state: 'test-state', code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', resource: origin + '/api/mcp' })
    const authorizePath = '/api/auth/oauth2/authorize?' + params
    const login = await auth.handler(request(authorizePath))
    assert.equal(login.status, 302)
    assert.ok(login.headers.get('location')?.includes('/mcp-connect/login'))
    const loginPage = await connect(new Request(new URL(login.headers.get('location')!, origin)), { params: Promise.resolve({ step: 'login' }) })
    assert.equal(loginPage.status, 200)
    const social = await auth.handler(request('/api/auth/sign-in/social', 'POST', { provider: 'google', callbackURL: '/mcp-connect/complete', oauth_query: new URL(login.headers.get('location')!, origin).search.slice(1) }))
    assert.equal(social.status, 200)
    const googleUrl = new URL((await social.json()).url)
    assert.equal(googleUrl.origin, 'https://accounts.google.com')
    assert.equal(googleUrl.searchParams.get('redirect_uri'), origin + '/api/auth/callback/google')
    const invalidPage = await connect(new Request(origin + '/mcp-connect/consent?client_id=forged'), { params: Promise.resolve({ step: 'consent' }) })
    assert.equal(invalidPage.status, 400)
    const consent = await auth.handler(request(authorizePath, 'GET', undefined, true))
    assert.equal(consent.status, 302)
    const consentUrl = new URL(consent.headers.get('location')!, origin)
    assert.equal(consentUrl.pathname, '/mcp-connect/consent')
    const consentPage = await connect(new Request(consentUrl, { headers: { cookie } }), { params: Promise.resolve({ step: 'consent' }) })
    assert.equal(consentPage.status, 200)
    assert.ok((await consentPage.text()).includes('자산·분류·거래와 합계 조회'))
    const approved = await auth.handler(request('/api/auth/oauth2/consent', 'POST', { accept: true, oauth_query: consentUrl.search.slice(1) }, true))
    assert.equal(approved.status, 200)
    const redirect = new URL((await approved.json()).url)
    assert.equal(redirect.searchParams.get('state'), 'test-state')
    const code = redirect.searchParams.get('code')!
    const tokenRequest = async (fields: Record<string, string>) => auth.handler(new Request(origin + '/api/auth/oauth2/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields) }))
    const tokenFields = { grant_type: 'authorization_code', client_id: client.client_id, code, code_verifier: verifier, redirect_uri: client.redirect_uris[0], resource: origin + '/api/mcp' }
    const wrongVerifier = await tokenRequest({ ...tokenFields, code_verifier: randomBytes(32).toString('base64url') })
    assert.ok([400, 401].includes(wrongVerifier.status))
    const freshAuthorization = await auth.handler(request(authorizePath, 'GET', undefined, true))
    const freshLocation = new URL(freshAuthorization.headers.get('location')!, origin)
    assert.ok(freshLocation.searchParams.get('code'), 'A failed PKCE attempt consumes its code; obtain a new code')
    tokenFields.code = freshLocation.searchParams.get('code')!
    const exchanged = await tokenRequest(tokenFields)
    assert.equal(exchanged.status, 200)
    const tokens = await exchanged.json()
    assert.ok(tokens.access_token && tokens.refresh_token)
    const rpc = (token: string, method: string, params?: unknown) => POST(new NextRequest(origin + '/api/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json', authorization: 'Bearer ' + token }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }))
    const unauthorized = await rpc('invalid', 'tools/list')
    assert.equal(unauthorized.status, 401)
    assert.ok(unauthorized.headers.get('www-authenticate')?.includes('oauth-protected-resource'))
    const listing = await rpc(tokens.access_token, 'tools/list')
    if (listing.status !== 200) { const failure = await listing.json(); console.error({ status: listing.status, error: failure.error, description: failure.error_description }) }
    assert.equal(listing.status, 200)
    const ledger = await rpc(tokens.access_token, 'tools/call', { name: 'query_ledger', arguments: { from: '2026-10-01', to: '2026-10-09' } })
    assert.equal(ledger.status, 200)
    assert.ok(!(await ledger.json()).result.isError)
    assert.equal((await rpc(tokens.access_token, 'tools/call', { name: 'record_receipt', arguments: {} })).status, 403, 'Read-only token cannot save receipts')
    const { workTools, isWriteTool } = await import('../lib/work-tools')
    for (const tool of workTools.filter(tool=>isWriteTool(tool.name))) assert.equal((await rpc(tokens.access_token,'tools/call',{name:tool.name,arguments:{}})).status,403,'Read-only token blocked: '+tool.name)
    params.set('scope','openid email offline_access ledger:read ledger:write')
    const writeAuthorization = await auth.handler(request('/api/auth/oauth2/authorize?'+params,'GET',undefined,true))
    let writeRedirect = new URL(writeAuthorization.headers.get('location')!,origin)
    if (writeRedirect.pathname === '/mcp-connect/consent') {
      const writeConsent = await auth.handler(request('/api/auth/oauth2/consent','POST',{accept:true,oauth_query:writeRedirect.search.slice(1)},true))
      assert.equal(writeConsent.status,200)
      writeRedirect = new URL((await writeConsent.json()).url)
    }
    const writeTokensResponse = await tokenRequest({...tokenFields,code:writeRedirect.searchParams.get('code')!})
    assert.equal(writeTokensResponse.status,200)
    const writeTokens = await writeTokensResponse.json()
    const writeArgs={request_id:'oauth-category',name:'OAuth fixture',type:'income'}
    const saved = await rpc(writeTokens.access_token,'tools/call',{name:'create_category',arguments:writeArgs})
    assert.equal(saved.status,200)
    const savedResult=(await saved.json()).result
    assert.ok(!savedResult.isError)
    assert.ok(savedResult.structuredContent.category.id)
    assert.equal((await (await rpc(writeTokens.access_token,'tools/call',{name:'create_category',arguments:writeArgs})).json()).result.structuredContent.duplicate,true)
    // Tokens for ChatGPT open the MCP route only, whatever their scope.
    await refuseEverywhere('read-only token', 401, { authorization: 'Bearer ' + tokens.access_token })
    await refuseEverywhere('read/write token', 401, { authorization: 'Bearer ' + writeTokens.access_token })
    const { DELETE: logout } = await import('../app/api/session/route')
    const endLogin = (from = origin) => logout(new NextRequest(origin + '/api/session', { method: 'DELETE', headers: { cookie, origin: from } }))
    assert.equal((await endLogin('https://attacker.example')).status, 403)
    // The auth library reports success even when its delete failed. The app must not.
    await db.execute("CREATE TRIGGER keep_login BEFORE DELETE ON work_auth_session BEGIN SELECT RAISE(ABORT, 'private'); END")
    await withPrivateLogs(async () => assert.equal((await endLogin()).status, 500))
    assert.equal((await appAssets(new NextRequest(origin+'/api/assets',{headers:{cookie}}))).status,200)
    await db.execute('DROP TRIGGER keep_login')
    const ended = await endLogin()
    assert.equal(ended.status, 200)
    assert.ok(ended.headers.getSetCookie().some(value => value.startsWith(ctx.authCookies.sessionToken.name + '=;') && /Max-Age=0/i.test(value)))
    await refuseEverywhere('signed-out login', 401, { cookie })
    // Logging out of the app leaves the approved ChatGPT connection alone.
    assert.equal((await rpc(tokens.access_token, 'tools/list')).status, 200)
    const refreshed = await tokenRequest({ grant_type: 'refresh_token', client_id: client.client_id, refresh_token: tokens.refresh_token, resource: origin + '/api/mcp' })
    if (refreshed.status !== 200) { const failure = await refreshed.json(); console.error({ error: failure.error, description: failure.error_description }) }
    assert.equal(refreshed.status, 200)
    const renewed = await refreshed.json()
    assert.ok(renewed.refresh_token !== tokens.refresh_token)
    assert.equal((await rpc(renewed.access_token, 'tools/list')).status, 200)
    assert.equal((await tokenRequest(tokenFields)).status, 400, 'Authorization code must be single-use')
    assert.equal((await tokenRequest({ grant_type: 'refresh_token', client_id: client.client_id, refresh_token: renewed.refresh_token, resource: origin + '/api/mcp' })).status, 400, 'Code replay revokes the refresh grant')
    const laterCookie = await signIn('later-session', owner.id)
    await db.execute('ALTER TABLE work_auth_user RENAME TO moved_user')
    await withPrivateLogs(() => refuseEverywhere('unreadable user', 503, { cookie: laterCookie }))
    await db.execute('ALTER TABLE moved_user RENAME TO work_auth_user')
    await db.executeMultiple('ALTER TABLE work_auth_session RENAME TO moved_session; ALTER TABLE work_auth_verification RENAME TO moved_verification')
    await withPrivateLogs(async () => {
      await refuseEverywhere('unreadable login', 503, { cookie: laterCookie })
      const consentWithoutDb = await connect(new Request(consentUrl, { headers: { cookie: laterCookie } }), { params: Promise.resolve({ step: 'consent' }) })
      assert.equal(consentWithoutDb.status, 503)
      assert.equal(consentWithoutDb.headers.get('cache-control'), 'no-store')
      const startWithoutDb = await authRoute(request('/api/auth/sign-in/social', 'POST', { provider: 'google', callbackURL: '/' }))
      assert.equal(startWithoutDb.status, 503)
      assert.deepEqual(Object.keys(await startWithoutDb.json()), ['error'])
      const callbackWithoutDb = await authRoute(request('/api/auth/callback/google?state=private-state&code=private-code'))
      assert.doesNotMatch(callbackWithoutDb.headers.get('location') + await callbackWithoutDb.text(), /private|SQL/i)
      const foreignCallback = await authRoute(request('/api/auth/sign-in/social', 'POST', { provider: 'google', callbackURL: 'https://attacker.example/?email=owner@example.com' }))
      assert.equal(foreignCallback.status, 403)
    })
    await db.executeMultiple('ALTER TABLE moved_session RENAME TO work_auth_session; ALTER TABLE moved_verification RENAME TO work_auth_verification')
    process.env.WORK_MCP_ALLOWED_EMAIL = 'different@example.com'
    assert.equal((await rpc(renewed.access_token, 'tools/list')).status, 403, 'Owner changes invalidate access')
    for (const tool of workTools) assert.equal((await rpc(renewed.access_token,'tools/call',{name:tool.name,arguments:{transaction_id:'owner-bank'}})).status,403,'Foreign owner blocked before IDs: '+tool.name)
    assert.equal((await appAssets(new NextRequest(origin+'/api/assets',{headers:{cookie: laterCookie}}))).status,403)
    delete process.env.GOOGLE_CLIENT_SECRET
    assert.equal(await getWorkAuth(), null)
    assert.equal((await rpc(process.env.WORK_MCP_TOKEN!, 'tools/list')).status, 200, 'Legacy token still works without Google setup')
    console.log('OAuth checks PASS: owner restriction, discovery, DCR, signed login/consent, PKCE, single-use code, JWT reads/writes, all write scopes, foreign-user/anonymous/expired/signed-out/MCP-token rejection on '+appMethods.length+' app methods and 18 MCP tools, logout, private failure answers and logs, refresh rotation, configuration fail-closed, legacy token')
  } finally {
    globalThis.fetch = originalFetch
    db.close()
    await rm(directory, { recursive: true, force: true })
  }
}
main().catch(error => { console.error(error instanceof Error ? error.stack : 'OAuth test failed'); process.exitCode = 1 })
