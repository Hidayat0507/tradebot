import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/database/schema'
import { processWebhookAlert } from '@/app/api/_middleware/webhook/process-webhook'

const mocks = vi.hoisted(() => ({ create: vi.fn(), save: vi.fn(), validate: vi.fn() }))
vi.mock('@/app/api/_middleware/exchange-middleware', () => ({
  createExchangeClient: mocks.create, validateMarket: mocks.validate,
}))
vi.mock('@/app/api/_middleware/webhook/save-trade', () => ({ saveTrade: mocks.save }))

const bot = { id: 'bot', user_id: 'owner', exchange: 'hyperliquid', name: 'Test',
  pair: 'ETH/USDC:USDC', api_key: '', api_secret: '', webhook_secret: '' }
const client = { from: () => ({ insert: () => ({ abortSignal: async () => ({ error: null }) }) }) } as unknown as SupabaseClient<Database>
const run = (mode: 'paper' | 'live', symbol: string) => {
  vi.stubEnv('TRADING_MODE', mode)
  return processWebhookAlert({ bot_id: 'bot', alert_id: 'test', action: 'buy', symbol, amount: 0.01, price: 2000 },
    { ...bot, mode }, client)
}

afterEach(() => { vi.clearAllMocks(); vi.unstubAllEnvs() })

describe('B9 configured symbol validation', () => {
  it.each(['paper', 'live'] as const)('rejects a DOGE alert on an ETH bot in %s mode', async mode => {
    await expect(run(mode, 'DOGE/USDC:USDC')).rejects.toMatchObject({
      statusCode: 400, message: 'Alert symbol must match the configured bot pair',
    })
    expect(mocks.create).not.toHaveBeenCalled()
    expect(mocks.save).not.toHaveBeenCalled()
  })

  it('does not treat a spot ticker or a different settlement as the configured perpetual', async () => {
    for (const symbol of ['ETHUSDC', 'ETH/USDC', 'ETH/USDC:USDT', 'BITGET:ETHUSDC.P']) {
      await expect(run('paper', symbol)).rejects.toMatchObject({ statusCode: 400 })
    }
  })

  it.each(['ETH/USDC:USDC', ' eth/usdc:usdc ', 'HYPERLIQUID:ETHUSDC.P'])(
    'accepts %s and uses the configured symbol for storage and live market lookup', async symbol => {
      mocks.save.mockResolvedValue({ size: 0.01, status: 'filled' })
      mocks.validate.mockResolvedValue(true)
      mocks.create.mockResolvedValue({
        fetchTicker: async () => ({ last: 2000 }),
        fetchBalance: async () => ({ USDC: { free: 1000 } }),
        createOrder: async () => ({ id: 'mock', status: 'closed' }),
      })
      for (const mode of ['paper', 'live'] as const) {
        await expect(run(mode, symbol)).resolves.toMatchObject({ size: 0.01 })
        expect(mocks.save.mock.lastCall?.[4]).toMatchObject({ symbol: bot.pair })
      }
      expect(mocks.validate).toHaveBeenCalledWith(expect.anything(), bot.pair)
    })
})
