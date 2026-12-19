/** Real HTTP + Auth + PostgREST + Postgres/RLS, restricted to the local Docker stack. */
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, openSync, closeSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { createServerClient, type CookieOptions } from '@supabase/ssr'
import { localEnv, localKeys, migrateLocal, root, startLocal, testLocalDb } from './local-supabase'

const base = 'http://127.0.0.1:3100'
const pine = 'strategy("Local e2e")\nfast = ta.sma(close, 5)\nslow = ta.sma(close, 20)\nif ta.crossover(fast, slow)\n    strategy.entry("L", strategy.long)\nif ta.crossunder(fast, slow)\n    strategy.close("L")'
let checks = 0
let regressionsFailed = 0
async function regression(label: string, test: () => Promise<boolean>) {
  try {
    if (await test()) {
      check(true, label)
      return
    }
  } catch {
    // Browser and HTTP errors can contain fixture values. Report only the check name.
  }
  regressionsFailed++
  console.error(`not ok - ${label}`)
}
function check(value: unknown, label: string): asserts value {
  assert.ok(value, label)
  console.log(`ok ${++checks} - ${label}`)
}
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

async function main() {
  startLocal()
  migrateLocal()
  testLocalDb()
  const keys = localKeys() // Local keys stay in memory and the child environment.
  const admin = createClient(keys.url, keys.service, { auth: { persistSession: false, autoRefreshToken: false } })
  const anon = createClient(keys.url, keys.anon, { auth: { persistSession: false, autoRefreshToken: false } })
  const users: string[] = []
  // Refuse an existing app; this suite must own the process and enforce paper mode.
  try {
    await fetch(base, { signal: AbortSignal.timeout(1000) })
    throw new Error('Port 3100 is occupied; stop that app before running local e2e')
  } catch (error) {
    if ((error as Error).message.startsWith('Port 3100')) throw error
  }
  const logPath = process.env.TRADEBOT_E2E_APP_LOG
    || resolve(mkdtempSync(resolve(tmpdir(), 'tradebot-local-e2e-')), 'app.log')
  const log = openSync(logPath, 'wx', 0o600)
  const app = spawn(process.execPath, [resolve(root, 'node_modules/next/dist/bin/next'), 'dev', '--hostname', '127.0.0.1', '--port', '3100'], {
    cwd: root, detached: true, stdio: ['ignore', log, log],
    env: {
      ...localEnv, NODE_ENV: 'development', NEXT_TELEMETRY_DISABLED: '1',
      NODE_OPTIONS: `--max-old-space-size=2048 --experimental-websocket --require=${resolve(root, 'scripts/local-e2e-network-guard.cjs')}`,
      TRADING_MODE: 'paper', PINE_AI_CONVERTER: 'off', ADMIN_EMAILS: '',
      NEXT_PUBLIC_SUPABASE_URL: keys.url, NEXT_PUBLIC_SUPABASE_ANON_KEY: keys.anon,
      SUPABASE_SERVICE_ROLE_KEY: keys.service, ENCRYPTION_KEY: randomBytes(32).toString('base64'),
      CRON_SECRET: randomBytes(32).toString('hex'),
    },
  })
  closeSync(log)
  app.on('error', () => { console.error('Local app could not start') })
  const exited = once(app, 'exit')

  const request = async (path: string, cookie = '', method = 'GET', body?: unknown, raw = false) => {
    const response = await fetch(`${base}${path}`, {
      method, headers: { 'Content-Type': 'application/json', Cookie: cookie },
      ...(body === undefined ? {} : { body: raw ? String(body) : JSON.stringify(body) }),
      redirect: 'manual', signal: AbortSignal.timeout(120_000),
    })
    const data = response.status === 204 ? null : await response.json().catch(() => null)
    return { status: response.status, data, location: response.headers.get('location') }
  }

  async function user() {
    const email = `local-${randomUUID()}@example.test`
    const password = randomBytes(24).toString('base64url')
    const client = createClient(keys.url, keys.anon, { auth: { persistSession: false, autoRefreshToken: false } })
    const signup = await client.auth.signUp({ email, password })
    assert.equal(signup.error, null, 'local signup succeeds')
    assert.ok(signup.data.user)
    const id = signup.data.user.id
    users.push(id)
    check((await client.auth.signInWithPassword({ email, password: 'incorrect-password' })).error, 'invalid password rejected')
    const cookies = new Map<string, string>()
    const browser = createServerClient(keys.url, keys.anon, { cookies: {
      getAll: () => [...cookies].map(([name, value]) => ({ name, value })),
      setAll: (items: { name: string; value: string; options: CookieOptions }[]) => { for (const item of items) cookies.set(item.name, item.value) },
    } })
    const signin = await browser.auth.signInWithPassword({ email, password })
    assert.equal(signin.error, null, 'local password login succeeds')
    assert.ok(signin.data.session)
    await client.auth.setSession(signin.data.session)
    check((await browser.auth.getUser()).data.user?.id === id, 'Auth verifies signed-in user')
    return { id, client, email, password, cookie: [...cookies].map(([name, value]) => `${name}=${value}`).join('; '), token: signin.data.session.access_token }
  }

  try {
    let ready = false
    for (let i = 0; i < 120; i++) {
      if (app.exitCode !== null) break
      try { if ((await fetch(`${base}/api/bots`, { signal: AbortSignal.timeout(2000) })).status === 401) { ready = true; break } } catch {}
      await wait(500)
    }
    check(ready, 'isolated Next.js app ready in paper mode')
    const a = await user()
    const b = await user()
    check((await request('/api/bots')).status === 401, 'anonymous bot API rejected')
    check((await request('/dashboard')).location?.endsWith('/auth'), 'anonymous dashboard redirects to auth')
    check((await request('/dashboard', a.cookie)).status === 200, 'authenticated dashboard renders')
    check((await request('/admin', a.cookie)).location?.endsWith('/dashboard'), 'non-admin blocked from admin page')

    const createBot = async (cookie: string, name: string) => {
      const response = await request('/api/bots', cookie, 'POST', {
        name, exchange: 'hyperliquid', pair: 'ETH/USDC:USDC', max_position_size: 0.01,
        enabled: true, mode: 'paper',
      })
      check(response.status === 201, 'bot created through authenticated API')
      return response.data.data as { id: string; webhook_secret: string; api_secret?: string; password?: string }
    }
    const botA = await createBot(a.cookie, 'Local A')
    const botB = await createBot(b.cookie, 'Local B')
    // Run browser navigation before the HTTP regressions consume the local IP budget.
    if (process.env.TRADEBOT_PLAYWRIGHT_MODULE) {
      const require = createRequire(import.meta.url)
      const { chromium } = require(process.env.TRADEBOT_PLAYWRIGHT_MODULE)
      const spec = pathToFileURL(resolve(root, 'scripts/local-supabase-browser.mjs')).href
      const { testBrowser } = await import(spec)
      const fillWebhook = () => request('/api/webhook', '', 'POST', {
        bot_id: botB.id, secret: botB.webhook_secret, symbol: 'ETH/USDC:USDC', action: 'buy',
        amount: 0.01, price: 2500, ts: new Date().toISOString(), alert_id: randomUUID(),
      })
      await testBrowser({ chromium, base, email: b.email, password: b.password, botId: botB.id, regression, fillWebhook })
    }
    const stored = await admin.from('bots').select('api_key, api_secret, webhook_secret, mode').eq('id', botA.id).single()
    check(stored.data?.mode === 'paper' && !stored.data.api_key && !stored.data.api_secret
      && stored.data.webhook_secret.startsWith('sha256:'), 'paper bot has no exchange credentials and its webhook secret is hashed')
    check((await request('/api/bots', a.cookie)).data.data.every((row: { user_id: string }) => row.user_id === a.id), 'bot list contains only the signed-in owner')
    check((await request(`/api/bots/${botB.id}`, a.cookie)).status === 404, 'cross-owner bot API read rejected')
    check((await request(`/api/bots/${botB.id}`, a.cookie, 'PUT', { name: 'forbidden' })).status === 404, 'cross-owner bot API update rejected')
    check((await request(`/api/bots/${botB.id}`, a.cookie, 'DELETE')).status === 404, 'cross-owner bot API delete rejected')
    check((await request(`/api/bots/${botA.id}`, a.cookie, 'PUT', { name: 'Renamed', user_id: b.id })).status === 200, 'owner can update editable fields')
    check((await admin.from('bots').select('user_id').eq('id', botA.id).single()).data?.user_id === a.id, 'API ignores forged ownership changes')

    const botPath = `/api/bots/${botA.id}`
    const malformedRequests = [
      ['/api/webhook', '', 'POST'],
      ['/api/bots', a.cookie, 'POST'],
      [botPath, a.cookie, 'PUT'],
    ]
    for (const [path, cookie, method] of malformedRequests) {
      await regression(`B1 ${method} ${path === botPath ? '/api/bots/:id' : path} rejects malformed and empty JSON`, async () => {
        const results = await Promise.all(['{bad', '', 'text alert'].map(raw => request(path, cookie, method, raw, true)))
        return results.every(result => result.status === 400 && result.data?.error === 'Invalid JSON body')
      })
    }
    const lacksCredentials = (record: object) => !['api_key', 'api_secret', 'password', 'webhook_secret'].some(field => field in record)
    await regression('B2 bot create only returns the one-time webhook secret', async () => {
      const { webhook_secret, ...record } = botA
      return /^[a-f0-9]{64}$/.test(webhook_secret) && lacksCredentials(record)
    })
    await regression('B2 bot list, detail and update omit credential fields', async () => {
      const list = await request('/api/bots', a.cookie)
      const detail = await request(botPath, a.cookie)
      const updated = await request(botPath, a.cookie, 'PUT', { name: 'Renamed' })
      return [list, detail, updated].every(result => result.status === 200)
        && detail.data.data.has_webhook_secret === true
        && list.data.data.length === 1 && [list.data.data[0], detail.data.data, updated.data.data].every(lacksCredentials)
    })
    await regression('B6 bot create and update reject invalid names, pairs and stop-loss values', async () => {
      const create = { name: 'Candidate', exchange: 'hyperliquid', pair: 'ETH/USDC:USDC' }
      for (const fields of [{ stoploss_percentage: 150 }, { stoploss_percentage: -5 }, { name: 'x'.repeat(5000) }]) {
        if ((await request('/api/bots', b.cookie, 'POST', { ...create, ...fields })).status !== 400) return false
      }
      for (const fields of [{ stoploss_percentage: 999 }, { stoploss_percentage: 0.09 },
        { stoploss_percentage: '5' }, { name: '  ' }, { pair: '' }]) {
        if ((await request(botPath, a.cookie, 'PUT', fields)).status !== 400) return false
      }
      return (await request(botPath, a.cookie, 'PUT', { stoploss_percentage: 50 })).status === 200
        && (await request(botPath, a.cookie, 'PUT', { stoploss_percentage: null })).status === 200
    })
    for (const [path, method] of [
      ['/api/admin/stats', 'GET'], ['/api/admin/users', 'GET'], [`/api/admin/users/${b.id}`, 'PATCH'],
      [`/api/admin/users/${b.id}/subscription`, 'DELETE'],
    ]) {
      await regression(`B7 admin ${method} ${path.replace(b.id, ':id')} returns 401 and 403`, async () => {
        const anonymous = await request(path, '', method, method === 'PATCH' ? {} : undefined)
        const denied = await request(path, a.cookie, method, method === 'PATCH' ? {} : undefined)
        return anonymous.status === 401 && denied.status === 403
      })
    }
    await regression('B8 owner toggles with the SSR session and non-owners cannot toggle', async () => {
      const toggle = `${botPath}/toggle`
      if ((await request(toggle, '', 'POST')).status !== 401 || (await request(toggle, b.cookie, 'POST')).status !== 404) return false
      if ((await request(toggle, a.cookie, 'POST')).status !== 200) return false
      const paused = await admin.from('bots').select('enabled').eq('id', botA.id).single()
      if (paused.data?.enabled !== false || (await request(toggle, a.cookie, 'POST')).status !== 200) return false
      return (await admin.from('bots').select('enabled').eq('id', botA.id).single()).data?.enabled === true
    })

    const preview = await request('/api/strategy/preview', a.cookie, 'POST', { pine, candles: 'sample' })
    check(preview.status === 200 && preview.data.ok, 'Pine preview backtests sample candles without exchange access')
    const strategyPath = `/api/bots/${botA.id}/strategy`
    const saved = await request(strategyPath, a.cookie, 'PUT', { pine })
    check(saved.status === 200 && saved.data.data.mode === 'paper' && saved.data.data.enabled === false, 'strategy saves as paper and disabled')
    check((await request(strategyPath, b.cookie)).status === 404, 'cross-owner strategy API rejected')
    check((await request(strategyPath, a.cookie, 'PUT', { pine, enabled: true })).status === 200, 'owner can update saved strategy')

    // Test PostgREST with actual user JWTs, without API ownership filters.
    const assertOwnRows = async (client: SupabaseClient, table: string, userId: string) => {
      const result = await client.from(table).select('user_id')
      assert.equal(result.error, null, `select ${table}`)
      check(result.data!.length > 0 && result.data!.every(row => row.user_id === userId), `${table}: RLS restricts JWT reads to owner`)
    }
    await assertOwnRows(a.client, 'bots', a.id)
    await assertOwnRows(a.client, 'bot_strategies', a.id)
    const hidden = await a.client.from('bots').update({ name: 'forbidden' }).eq('id', botB.id).select('id')
    check(!hidden.error && hidden.data?.length === 0, 'RLS cross-owner update affects no rows')
    const hiddenDelete = await a.client.from('bots').delete().eq('id', botB.id).select('id')
    check(!hiddenDelete.error && hiddenDelete.data?.length === 0, 'RLS cross-owner delete affects no rows')
    check((await a.client.from('bots').insert({ user_id: b.id, name: 'spoof', exchange: 'hyperliquid', pair: 'ETH/USDC:USDC', max_position_size: 1 })).error, 'RLS rejects forged owner insert')
    check((await a.client.from('bot_strategies').insert({ bot_id: botB.id, user_id: a.id, pine_source: pine, definition: {} })).error, 'strategy RLS rejects attaching another owner bot')
    check((await a.client.from('bot_strategies').update({ last_candle_time: new Date().toISOString() }).eq('bot_id', botA.id)).error, 'strategy cursor is server-owned')
    for (const field of ['api_key', 'api_secret', 'password', 'webhook_secret']) {
      check((await a.client.from('bots').update({ [field]: 'forbidden' }).eq('id', botA.id)).error, `direct credential write denied: ${field}`)
    }
    for (const table of ['bots', 'trades', 'logs', 'bot_strategies', 'signals']) {
      check((await anon.from(table).select('*')).error, `anonymous table access denied: ${table}`)
    }
    check((await a.client.from('signals').select('*')).error, 'authenticated clients cannot read replay claims')

    const payload = { bot_id: botA.id, secret: botA.webhook_secret, symbol: 'ETH/USDC:USDC',
      action: 'buy', amount: 0.01, price: 3000, ts: new Date().toISOString(), alert_id: randomUUID() }
    await regression('unauthenticated webhooks leave owner activity and retention untouched', async () => {
      const fixture = await admin.from('logs').insert({
        bot_id: botA.id, user_id: a.id, type: 'info', message: 'retention fixture',
      }).select('id').single()
      if (fixture.error) return false
      const backdated = await admin.from('logs').update({ timestamp: '2000-01-01T00:00:00Z' }).eq('id', fixture.data.id)
      if (backdated.error) return false
      const activity = () => a.client.from('logs').select('id').order('id').eq('bot_id', botA.id)
      const before = await activity()
      const badSecret = await request('/api/webhook', '', 'POST', { ...payload, secret: 'incorrect' })
      const invalid = await request('/api/webhook', '', 'POST', { ...payload, secret: undefined, action: 'unknown' })
      const after = await activity()
      return badSecret.status === 401 && invalid.status === 400 && !before.error && !after.error
        && before.data.some(row => row.id === fixture.data.id)
        && JSON.stringify(after.data) === JSON.stringify(before.data)
    })
    check((await request('/api/webhook', '', 'POST', { ...payload, secret: 'incorrect' })).status === 401, 'webhook rejects invalid secret')
    check((await request('/api/webhook', '', 'POST', { ...payload, ts: '2000-01-01T00:00:00Z' })).status === 400, 'webhook rejects stale timestamp')
    const buy = await request('/api/webhook', '', 'POST', payload)
    check(buy.status === 200 && buy.data.data.trade.external_id.startsWith('paper-'), 'paper buy persists simulated fill through real database')
    check((await request('/api/webhook', '', 'POST', payload)).status === 409, 'durable replay claim rejects duplicate webhook')
    const sell = await request('/api/webhook', '', 'POST', { ...payload, action: 'sell', price: 3100, alert_id: randomUUID(), ts: new Date().toISOString() })
    check(sell.status === 200 && sell.data.data.trade.pnl === 1, 'paper sell persists calculated PnL')
    const alertWith = (fields: Record<string, unknown>) => request('/api/webhook', '', 'POST', {
      ...payload, ...fields, alert_id: randomUUID(), ts: new Date().toISOString(),
    })
    await regression('B4 webhook and bot lifecycle events are written for the owner only', async () => {
      const owner = await a.client.from('logs').select('message, details').eq('bot_id', botA.id)
      const other = await b.client.from('logs').select('id').eq('bot_id', botA.id)
      const messages = new Set(owner.data?.map((row: { message: string }) => row.message))
      return !owner.error && !other.error && other.data.length === 0
        && ['Bot created', 'Bot updated', 'Bot started', 'Bot stopped', 'Webhook received',
          'Webhook rejected', 'Order placed', 'Order filled'].every(message => messages.has(message))
        && owner.data.some((row: { details: unknown }) => row.details && typeof row.details === 'object' && 'reason' in row.details && row.details.reason === 'invalid_alert')
        && !JSON.stringify(owner.data).includes(botA.webhook_secret)
    })
    await regression('B3 50 ETH sell clamps to held quantity, then a repeated sell writes nothing', async () => {
      const entry = await alertWith({ price: 2000, amount: 0.25 })
      const oversell = await alertWith({ action: 'sell', price: 2500, amount: 50 })
      const repeat = await alertWith({ action: 'sell', price: 2500, amount: 1 })
      const { count } = await a.client.from('trades').select('id', { count: 'exact', head: true })
        .eq('bot_id', botA.id).eq('symbol', payload.symbol)
      return entry.status === 200 && oversell.status === 200 && oversell.data.data.trade.size === 0.25
        && oversell.data.data.trade.pnl === 125 && oversell.data.data.paperFill?.requestedQuantity === 50
        && oversell.data.data.paperFill?.filledQuantity === 0.25
        && repeat.status === 400 && repeat.data.error === 'No paper position to sell' && count === 4
    })
    await regression('B3 partial FIFO fill and simultaneous sells cannot overdraw the remainder', async () => {
      if ((await alertWith({ price: 2000, amount: 0.2 })).status !== 200
        || (await alertWith({ price: 2400, amount: 0.3 })).status !== 200) return false
      const partial = await alertWith({ action: 'sell', price: 2500, amount: 0.3 })
      const concurrent = await Promise.all([
        alertWith({ action: 'sell', price: 2600, amount: 0.2 }),
        alertWith({ action: 'sell', price: 2600, amount: 0.2 }),
      ])
      const exact = concurrent.find(result => result.status === 200)
      return partial.status === 200 && partial.data.data.trade.pnl === 110
        && exact?.data.data.trade.size === 0.2 && exact.data.data.trade.pnl === 40
        && concurrent.filter(result => result.status === 400).length === 1
    })
    await regression('B4 clamped sells log requested and filled quantities', async () => {
      const { data } = await a.client.from('logs').select('details').eq('bot_id', botA.id)
        .eq('message', 'Paper sell clamped to held quantity').single()
      return Boolean(data?.details && typeof data.details === 'object' && 'requestedQuantity' in data.details
        && data.details.requestedQuantity === 50 && 'filledQuantity' in data.details && data.details.filledQuantity === 0.25)
    })
    await regression('B9 paper ETH bot rejects and logs a DOGE alert, and canonicalizes equivalent symbols', async () => {
      const rejected = await alertWith({ symbol: 'DOGE/USDC:USDC' })
      const matched = await alertWith({ symbol: 'HYPERLIQUID:ETHUSDC.P' })
      const { data } = await a.client.from('logs').select('id').eq('bot_id', botA.id)
        .eq('details->>reason', 'symbol_mismatch').single()
      return rejected.status === 400 && rejected.data.error === 'Alert symbol must match the configured bot pair'
        && matched.status === 200 && matched.data.data.trade.symbol === payload.symbol && Boolean(data)
    })
    await regression('B10 paper asset balance uses the open position and last fill price', async () => {
      const result = await request(`/api/exchange/balance?botId=${botA.id}`, a.cookie)
      return result.status === 200 && result.data.data.mode === 'paper'
        && result.data.data.balance.total.ETH === 0.01 && result.data.data.prices.ETH === 3000
    })
    await assertOwnRows(a.client, 'trades', a.id)
    check((await b.client.from('trades').select('id').eq('bot_id', botA.id)).data?.length === 0, 'other user cannot read paper fills')
    for (const [scope, userId, botId] of [['own', a.id, botA.id], ['other', b.id, botB.id]]) {
      await regression(`authenticated client cannot insert ${scope} trades`, async () => {
        const { error } = await a.client.from('trades').insert({
          user_id: userId, bot_id: botId, external_id: 'paper-client-fixture',
          symbol: payload.symbol, side: 'buy', status: 'filled', size: 1, price: 3000,
        })
        return error?.code === '42501'
      })
      await regression(`authenticated client cannot update ${scope} trades`, async () => {
        const { error } = await a.client.from('trades').update({ price: 1 }).eq('bot_id', botId)
        return error?.code === '42501'
      })
      await regression(`authenticated client cannot delete ${scope} trades`, async () => {
        const { error } = await a.client.from('trades').delete().eq('bot_id', botId)
        return error?.code === '42501'
      })
    }
    for (const user of [a, b]) {
      assert.equal((await admin.from('logs').insert({ user_id: user.id, bot_id: user.id === a.id ? botA.id : botB.id, type: 'info', message: 'local fixture' })).error, null)
      assert.equal((await admin.from('user_subscriptions').insert({ user_id: user.id, plan: 'free' })).error, null)
    }
    await assertOwnRows(a.client, 'logs', a.id)
    await assertOwnRows(a.client, 'user_subscriptions', a.id)
    await a.client.from('user_subscriptions').update({ plan: 'pro' }).eq('user_id', a.id)
    check((await admin.from('user_subscriptions').select('plan').eq('user_id', a.id).single()).data?.plan === 'free', 'subscription plan cannot be elevated by client')
    const dashboard = await request('/api/strategy/dashboard', a.cookie)
    check(dashboard.status === 200 && dashboard.data.data.strategies.length === 1 && dashboard.data.data.trades.length === 9, 'strategy dashboard returns owner strategy and paper fills')
    check((await request('/api/cron/paper-strategies')).status === 401, 'scheduler rejects missing cron authorization')
    check((await request(strategyPath, a.cookie, 'DELETE')).status === 200, 'owner can delete strategy')
    check((await request(`/api/bots/${botA.id}`, a.cookie, 'DELETE')).status === 204, 'owner can delete bot')
    check((await admin.from('trades').select('id').eq('bot_id', botA.id)).data?.length === 0, 'bot deletion cascades to paper fills')
    assert.equal((await a.client.auth.signOut()).error, null)
    check((await a.client.auth.getSession()).data.session === null, 'sign-out clears local auth session')
    if (regressionsFailed) throw new Error(`${regressionsFailed} regression checks failed; ${checks} checks passed`)
    console.log(`PASS: ${checks} local e2e checks plus pgTAP owner/RLS suite; no external connections allowed.`)
  } finally {
    for (const id of users) {
      const result = await admin.auth.admin.deleteUser(id)
      if (result.error) console.error('Local fixture cleanup failed (user details omitted).')
    }
    if (app.pid) {
      try { process.kill(-app.pid, 'SIGTERM') } catch {}
      await Promise.race([exited, wait(5000)])
      try { process.kill(-app.pid, 'SIGKILL') } catch {}
    }
    console.log(`Local app log (private): ${logPath}`)
  }
}
main().catch(error => { console.error(`FAIL: ${(error as Error).message}`); process.exitCode = 1 })
