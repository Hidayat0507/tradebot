import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({
  cookie: { from: vi.fn(), auth: { getUser: vi.fn() } },
  service: { from: vi.fn() },
  createService: vi.fn(),
  loadMarkets: vi.fn(), fetchBalance: vi.fn(), sandbox: vi.fn(),
}))
vi.mock('@/utils/supabase/server', () => ({
  createClient: async () => mocks.cookie,
  createServiceClient: mocks.createService,
}))
vi.mock('ccxt', () => ({ default: { bitget: vi.fn(), hyperliquid: vi.fn() } }))
vi.mock('@/lib/exchanges/registry', () => ({
  listEnabledExchanges: () => [{ id: 'bitget' }],
  getExchangePlugin: () => ({
    id: 'bitget',
    createClient: async () => {
      const client = { id: 'bitget', options: { sandboxMode: false },
        loadMarkets: mocks.loadMarkets, fetchBalance: mocks.fetchBalance, setSandboxMode: mocks.sandbox }
      mocks.sandbox.mockImplementation((enabled: boolean) => { client.options.sandboxMode = enabled })
      return client
    },
  }),
}))
vi.mock('@/utils/encryption', () => ({ encrypt: async (value: string) => `encrypted:${value}` }))
vi.mock('@/lib/subscriptions', () => ({ resolveBotLimit: async () => ({ limit: null }) }))
vi.mock('@/lib/logging', () => ({ logger: { info: vi.fn(), error: vi.fn() },
  normalizeError: (error: unknown) => error instanceof Error ? error : new Error('mock error') }))

import { POST as createBot } from '@/app/api/bots/route'
import { PUT } from '@/app/api/bots/[id]/route'
import { POST as rotate } from '@/app/api/bots/[id]/webhook-secret/route'
import { validateAndStoreCredentials } from '@/app/api/_middleware/exchange'

function query(result: unknown) {
  const builder = { select: vi.fn(), eq: vi.fn(), single: vi.fn(), maybeSingle: vi.fn(), insert: vi.fn(), update: vi.fn(),
    then: (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve) }
  for (const method of ['select', 'eq', 'insert', 'update'] as const) builder[method].mockReturnValue(builder)
  builder.single.mockResolvedValue(result)
  builder.maybeSingle.mockResolvedValue(result)
  return builder
}
let ownerQuery: ReturnType<typeof query>
let writeQuery: ReturnType<typeof query>
const props = { params: Promise.resolve({ id: 'bot-id' }) }
const request = (body = {}) => new NextRequest('http://localhost/api/bots', {
  method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' },
})

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv('TRADING_MODE', 'live') // All exchange calls are mocked in this file.
  mocks.cookie.auth.getUser.mockResolvedValue({ data: { user: { id: 'owner' } }, error: null })
  ownerQuery = query({ data: { id: 'bot-id', user_id: 'owner', exchange: 'bitget', pair: 'BTC/USDT', mode: 'live' }, error: null })
  writeQuery = query({ data: { id: 'bot-id' }, error: null })
  mocks.cookie.from.mockReturnValue(ownerQuery)
  mocks.service.from.mockReturnValue(writeQuery)
  mocks.createService.mockReturnValue(mocks.service)
})

afterEach(() => vi.unstubAllEnvs())

describe('service-only bot credential writes', () => {
  it('creates with the authenticated owner and encrypted credentials via service client', async () => {
    const response = await createBot(request({ name: 'bot', exchange: 'bitget', pair: 'BTC/USDT',
      mode: 'live', user_id: 'attacker', api_key: 'dummy-key', api_secret: 'dummy-secret', password: 'dummy-password' }))
    expect(response.status).toBe(201)
    expect(writeQuery.insert).toHaveBeenCalledWith(expect.objectContaining({ user_id: 'owner',
      api_secret: 'encrypted:dummy-secret', password: 'encrypted:dummy-password',
      webhook_secret: expect.stringMatching(/^sha256:/) }))
    expect((await response.json()).data.webhook_secret).toMatch(/^[a-f0-9]{64}$/)
    expect(ownerQuery.insert).not.toHaveBeenCalled()
  })
  it('updates only allowed fields with both owner and bot filters', async () => {
    expect((await PUT(request({ api_secret: 'dummy', user_id: 'attacker', id: 'other', webhook_secret: 'bad' }), props)).status).toBe(200)
    const payload = writeQuery.update.mock.calls[0][0]
    expect(payload.api_secret).toBe('encrypted:dummy')
    for (const field of ['user_id', 'id', 'webhook_secret']) expect(payload).not.toHaveProperty(field)
    expect(writeQuery.eq.mock.calls).toEqual([['id', 'bot-id'], ['user_id', 'owner']])
  })
  it('rotates secrets through the service client after ownership verification', async () => {
    expect((await rotate(request(), props)).status).toBe(200)
    expect(writeQuery.update).toHaveBeenCalledWith(expect.objectContaining({ webhook_secret: expect.stringMatching(/^sha256:/) }))
    expect(writeQuery.eq).toHaveBeenCalledWith('user_id', 'owner')
  })
  it('stores validated credentials through the service client', async () => {
    await validateAndStoreCredentials(request(), 'bot-id', 'dummy-key', 'dummy-secret', 'bitget', 'dummy-password')
    expect(writeQuery.update).toHaveBeenCalledWith(expect.objectContaining({ api_key: 'dummy-key', api_secret: 'encrypted:dummy-secret', password: 'encrypted:dummy-password' }))
    expect(writeQuery.eq).toHaveBeenCalledWith('user_id', 'owner')
  })
  it.each(['update', 'rotate', 'validate'])('denies non-owned bot %s before service or exchange access', async action => {
    ownerQuery.single.mockResolvedValue({ data: null, error: { message: 'not found' } })
    if (action === 'update') expect((await PUT(request(), props)).status).toBe(404)
    if (action === 'rotate') expect((await rotate(request(), props)).status).toBe(404)
    if (action === 'validate') await expect(validateAndStoreCredentials(request(), 'bot-id', 'dummy', 'dummy', 'bitget')).rejects.toMatchObject({ message: 'Bot not found', statusCode: 404 })
    expect(mocks.createService).not.toHaveBeenCalled()
    expect(mocks.loadMarkets).not.toHaveBeenCalled()
  })
  it('denies unauthenticated creation before service access', async () => {
    mocks.cookie.auth.getUser.mockResolvedValue({ data: { user: null }, error: null })
    expect((await createBot(request())).status).toBe(401)
    expect(mocks.createService).not.toHaveBeenCalled()
  })
})

describe('bot order-size request validation', () => {
  const required = { name: 'bot', exchange: 'bitget', pair: 'BTC/USDT' }

  describe.each(['create', 'update'] as const)('%s', action => {
    const submit = (body: Record<string, unknown>) => action === 'create'
      ? createBot(request(body)) : PUT(request(body), props)

    it.each([0, -1, 0.001, 100.01, null, '25', '', true, [], {}].map(value => [value]))(
      'rejects invalid order size %j before service access', async max_position_size => {
        const response = await submit({ ...required, max_position_size })
        expect(response.status).toBe(400)
        expect((await response.json()).error).toContain('Order size')
        expect(mocks.createService).not.toHaveBeenCalled()
        expect(writeQuery.insert).not.toHaveBeenCalled()
        expect(writeQuery.update).not.toHaveBeenCalled()
      },
    )

    it.each(['1e400', '-1e400'])('rejects JSON numeric overflow %s', async number => {
      const req = new NextRequest('http://localhost/api/bots', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(required).replace(/}$/, `,"max_position_size":${number}}`),
      })
      const response = await (action === 'create' ? createBot(req) : PUT(req, props))
      expect(response.status).toBe(400)
      expect(mocks.createService).not.toHaveBeenCalled()
    })

    it.each([0.01, 25, 100])('preserves valid order size %s', async max_position_size => {
      const response = await submit({ ...required, max_position_size })
      expect(response.status).toBe(action === 'create' ? 201 : 200)
      const write = action === 'create' ? writeQuery.insert : writeQuery.update
      expect(write).toHaveBeenCalledWith(expect.objectContaining({ max_position_size }))
    })

    it('allows an omitted order size', async () => {
      const response = await submit(required)
      expect(response.status).toBe(action === 'create' ? 201 : 200)
      const write = action === 'create' ? writeQuery.insert : writeQuery.update
      expect(write.mock.calls[0][0].max_position_size).toBe(action === 'create' ? 0.01 : undefined)
    })
  })
})

describe('B10 bot creation modes', () => {
  const settings = { name: 'Mode test', exchange: 'bitget', pair: 'BTC/USDT' }
  it('defaults to paper, discards credentials and never validates against an exchange', async () => {
    const response = await createBot(request({ ...settings, api_key: 'unused', api_secret: 'unused' }))
    expect(response.status).toBe(201)
    expect(writeQuery.insert).toHaveBeenCalledWith(expect.objectContaining({ mode: 'paper', api_key: '', api_secret: '' }))
    expect(mocks.loadMarkets).not.toHaveBeenCalled()
  })
  it.each(['testnet', 'live', 'unknown'])('rejects invalid or unconfigured %s before writing', async mode => {
    expect((await createBot(request({ ...settings, mode }))).status).toBe(400)
    expect(writeQuery.insert).not.toHaveBeenCalled()
    expect(mocks.loadMarkets).not.toHaveBeenCalled()
  })
  const credentialFields = { api_key: 'dummy-key', api_secret: 'dummy-secret', password: 'dummy-password' }

  it('validates live credentials before writing, with no sandbox switch', async () => {
    expect((await createBot(request({ ...settings, ...credentialFields, mode: 'live' }))).status).toBe(201)
    expect(mocks.fetchBalance.mock.invocationCallOrder[0]).toBeLessThan(writeQuery.insert.mock.invocationCallOrder[0])
    expect(mocks.sandbox).not.toHaveBeenCalled()
    expect(writeQuery.insert).toHaveBeenCalledWith(expect.objectContaining({ mode: 'live' }))
  })

  it('rejects a live credential failure without creating a bot or leaking the exchange error', async () => {
    mocks.fetchBalance.mockRejectedValue(new Error('sensitive exchange detail'))
    const response = await createBot(request({ ...settings, ...credentialFields, mode: 'live' }))
    expect(response.status).toBe(400)
    expect(await response.text()).not.toContain('sensitive exchange detail')
    expect(writeQuery.insert).not.toHaveBeenCalled()
  })

  it('switches Bitget testnet to sandbox before checking credentials and persists testnet mode', async () => {
    const response = await createBot(request({ ...settings, ...credentialFields, mode: 'testnet', pair: 'BTC/USDT:USDT' }))
    expect(response.status).toBe(201)
    expect(mocks.sandbox).toHaveBeenCalledWith(true)
    expect(mocks.sandbox.mock.invocationCallOrder[0]).toBeLessThan(mocks.loadMarkets.mock.invocationCallOrder[0])
    expect(mocks.fetchBalance).toHaveBeenCalledWith({ type: 'swap' })
    expect(writeQuery.insert).toHaveBeenCalledWith(expect.objectContaining({ mode: 'testnet' }))
  })

  it('rejects Bitget testnet spot and live validation when the server is paper-only', async () => {
    expect((await createBot(request({ ...settings, ...credentialFields, mode: 'testnet' }))).status).toBe(400)
    vi.stubEnv('TRADING_MODE', 'paper')
    expect((await createBot(request({ ...settings, ...credentialFields, mode: 'live' }))).status).toBe(400)
    expect(mocks.loadMarkets).not.toHaveBeenCalled()
    expect(writeQuery.insert).not.toHaveBeenCalled()
  })

  it('rejects attempts to mass-assign the mode after creation', async () => {
    expect((await PUT(request({ mode: 'live' }), props)).status).toBe(400)
    expect(writeQuery.update).not.toHaveBeenCalled()
  })
})
