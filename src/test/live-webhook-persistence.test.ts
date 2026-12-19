import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { processWebhookAlert } from '@/app/api/_middleware/webhook/process-webhook'

const mocks = vi.hoisted(() => ({
  createOrder: vi.fn(), save: vi.fn(), activity: vi.fn(),
}))
vi.mock('@/app/api/_middleware/exchange-middleware', () => ({
  createExchangeClient: async () => ({
    fetchTicker: async () => ({ last: 50_000 }),
    fetchBalance: async () => ({ USDT: { free: 1000 } }),
    createOrder: mocks.createOrder,
  }),
  validateMarket: async () => true,
}))
vi.mock('@/app/api/_middleware/webhook/save-trade', () => ({ saveTrade: mocks.save }))
vi.mock('@/lib/bot-activity', () => ({ recordBotActivity: mocks.activity }))

const bot = { id: 'bot', user_id: 'owner', exchange: 'bitget', pair: 'BTC/USDT',
  api_key: '', api_secret: '', webhook_secret: '', name: 'fixture', mode: 'live' as const }
const alert = { bot_id: bot.id, symbol: bot.pair, action: 'buy' as const, alert_id: 'evt' }
const trade = { id: 'saved-trade' }
const run = () => processWebhookAlert(alert, bot, {} as Parameters<typeof processWebhookAlert>[2])
const events = () => mocks.activity.mock.calls.map(([, , entry]) => entry)

beforeEach(() => {
  vi.resetAllMocks()
  // Only the fully mocked exchange exercises this branch.
  vi.stubEnv('TRADING_MODE', undefined)
  mocks.createOrder.mockResolvedValue({ id: 'exchange-order-123', status: 'closed', filled: 0.001 })
  mocks.save.mockResolvedValue(trade)
})
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks() })

describe('live webhook persistence activity', () => {
  it('records one failure when the exchange rejects by throwing', async () => {
    mocks.createOrder.mockRejectedValue(new Error('private fixture'))
    await expect(run()).rejects.toThrow('Failed to execute trade')
    expect(events()).toEqual([{ event: 'order_failed' }])
    expect(mocks.save).not.toHaveBeenCalled()
  })

  it('does not persist a fill when the exchange returns a rejected order', async () => {
    mocks.createOrder.mockResolvedValue({ id: 'exchange-order-123', status: 'rejected', filled: 0 })
    await expect(run()).rejects.toThrow('Order rejected by exchange')
    expect(events()).toEqual([{ event: 'order_failed' }])
    expect(mocks.save).not.toHaveBeenCalled()
  })

  it('reports an accepted order whose trade could not be saved with its exchange reference', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.save.mockRejectedValue(new Error('private fixture'))
    await expect(run()).rejects.toThrow('Order placed on exchange but could not be saved')
    expect(events()).toEqual([
      { event: 'order_placed' },
      { event: 'order_persist_failed', orderReference: 'exchange-order-123' },
    ])
    expect(error).toHaveBeenCalledWith('Order placed on exchange but could not be saved', {
      botId: bot.id, orderReference: 'exchange-order-123',
    })
  })

  it('records placed after exchange acceptance and filled after persistence', async () => {
    expect(await run()).toBe(trade)
    expect(events()).toEqual([{ event: 'order_placed' }, { event: 'order_filled' }])
    const [placed, filled] = mocks.activity.mock.invocationCallOrder
    expect(mocks.createOrder.mock.invocationCallOrder[0]).toBeLessThan(placed)
    expect(placed).toBeLessThan(mocks.save.mock.invocationCallOrder[0])
    expect(mocks.save.mock.invocationCallOrder[0]).toBeLessThan(filled)
  })
})
