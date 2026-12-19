import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { POST } from '@/app/api/webhook/route'

const mocks = vi.hoisted(() => ({ log: vi.fn(), claim: vi.fn(), fill: vi.fn() }))
const bot = { id: '7cc4d715-d597-4bbb-9bd5-5ea190d641c7', user_id: 'owner', enabled: true, exchange: 'bitget',
  pair: 'ETH/USDT', mode: 'paper', webhook_secret: 'fixture-only' }

vi.mock('@/utils/supabase/server', () => ({
  createServiceClient: () => ({
    from: (table: string) => {
      if (table === 'bots') return { select: () => ({ eq: () => ({ single: async () => ({ data: bot }), maybeSingle: async () => ({ data: bot }) }) }) }
      if (table === 'signals') return { insert: mocks.claim }
      if (table === 'logs') return { insert: (...args: unknown[]) => ({ abortSignal: () => mocks.log(...args) }) }
      if (table === 'trades') return { insert: () => ({ select: () => ({ single: async () => ({ data: { size: 0.25 }, error: null }) }) }) }
      throw new Error('Unexpected table')
    },
    rpc: mocks.fill,
  }),
}))

const post = (fields = {}) => POST(new NextRequest('http://localhost/api/webhook', {
  method: 'POST', body: JSON.stringify({ bot_id: bot.id, symbol: bot.pair, action: 'buy', ts: new Date().toISOString(),
    alert_id: crypto.randomUUID(), price: 2500, amount: 0.25, secret: bot.webhook_secret, ...fields }),
}))
const events = () => mocks.log.mock.calls.map(([row]) => row.message)

beforeEach(() => {
  vi.resetAllMocks()
  mocks.claim.mockResolvedValue({ error: null })
  mocks.log.mockResolvedValue({ error: null })
  mocks.fill.mockResolvedValue({ data: [{ size: 0.25, status: 'filled', external_id: 'paper-fixture' }], error: null })
})
afterEach(() => { vi.restoreAllMocks() })

describe('B4 webhook activity', () => {
  it('records webhook received, order placed and order filled for the bot owner', async () => {
    expect((await post()).status).toBe(200)
    expect(events()).toEqual(['Webhook received', 'Order placed', 'Order filled'])
    for (const [row] of mocks.log.mock.calls) {
      expect(row).toMatchObject({ user_id: bot.user_id, bot_id: bot.id })
      expect(JSON.stringify(row)).not.toContain(bot.webhook_secret)
    }
  })
  it.each([
    ['wrong secret', { secret: 'private-fixture' }, 401],
    ['missing secret', { secret: undefined }, 400],
    ['invalid payload and wrong secret', { action: 'unknown', secret: 'private-fixture' }, 400],
  ])('keeps owner activity untouched for %s', async (_label, fields, status) => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect((await post(fields)).status).toBe(status)
    expect(events()).toEqual([])
    expect(warning).toHaveBeenCalledWith('Unauthenticated webhook rejected')
    expect(JSON.stringify(warning.mock.calls)).not.toContain('private-fixture')
    expect(mocks.claim).not.toHaveBeenCalled()
  })
  it('records a verified-secret rejection for an invalid payload', async () => {
    expect((await post({ action: 'unknown' })).status).toBe(400)
    expect(events()).toEqual(['Webhook received', 'Webhook rejected'])
    expect(mocks.log.mock.lastCall?.[0]).toMatchObject({ details: { reason: 'invalid_alert' } })
    expect(mocks.claim).not.toHaveBeenCalled()
  })
  it('records symbol_mismatch before any paper fill', async () => {
    expect((await post({ symbol: 'DOGE/USDT' })).status).toBe(400)
    expect(mocks.log.mock.lastCall?.[0]).toMatchObject({ details: { reason: 'symbol_mismatch' } })
    expect(mocks.fill).not.toHaveBeenCalled()
  })
  it('records order failed on a persistence error, without the underlying error text', async () => {
    mocks.fill.mockResolvedValue({ data: null, error: { message: 'private-fixture' } })
    expect((await post()).status).toBe(500)
    expect(events()).toEqual(['Webhook received', 'Order failed'])
    expect(JSON.stringify(mocks.log.mock.calls)).not.toContain('private-fixture')
  })
  it('keeps a successful webhook response when activity storage fails', async () => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
    mocks.log.mockRejectedValue(new Error('private-fixture'))
    expect((await post()).status).toBe(200)
    expect(warning).toHaveBeenCalledWith('Could not record bot activity')
    expect(JSON.stringify(warning.mock.calls)).not.toContain('private-fixture')
  })
})
