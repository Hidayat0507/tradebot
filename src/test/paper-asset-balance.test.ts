import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GET } from '@/app/api/exchange/balance/route'

const mocks = vi.hoisted(() => ({
  from: vi.fn(), single: vi.fn(), inventory: vi.fn(), createExchange: vi.fn(), fetchBalance: vi.fn(),
}))
vi.mock('@/utils/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'owner' } }, error: null }) },
    from: mocks.from,
  }),
  createServiceClient: () => ({ rpc: mocks.inventory }),
}))
vi.mock('@/app/api/_middleware/exchange-middleware', () => ({
  createExchangeClient: mocks.createExchange, fetchBalance: mocks.fetchBalance, resolveExchangeCredentials: vi.fn(),
}))

const get = () => GET(new NextRequest('http://localhost/api/exchange/balance?botId=paper-bot'))

beforeEach(() => {
  vi.resetAllMocks()
  mocks.from.mockImplementation(() => {
    const query = { select: vi.fn(), eq: vi.fn(), single: mocks.single }
    query.select.mockReturnValue(query)
    query.eq.mockReturnValue(query)
    return query
  })
  mocks.inventory.mockResolvedValue({ data: [{ open_size: 0.25, pnl: 0, last_price: 2500 }], error: null })
})
afterEach(() => vi.unstubAllEnvs())

describe('B10 paper asset balance', () => {
  it.each([['paper', 'live'], ['live', 'paper']] as const)(
    'derives holdings without exchange access for mode %s with server in %s mode', async (mode, serverMode) => {
      vi.stubEnv('TRADING_MODE', serverMode)
      mocks.single.mockResolvedValue({ data: { mode, exchange: 'hyperliquid', pair: 'ETH/USDC:USDC' }, error: null })
      const response = await get()
      expect(response.status).toBe(200)
      expect((await response.json()).data).toMatchObject({
        mode: 'paper', balance: { total: { ETH: 0.25 }, free: { ETH: 0.25 }, used: {} }, prices: { ETH: 2500 },
      })
      expect(mocks.from).toHaveBeenCalledTimes(1)
      expect(mocks.inventory).toHaveBeenCalledWith('paper_inventory', expect.objectContaining({
        p_bot_id: 'paper-bot', p_user_id: 'owner', p_size: 0,
      }))
      expect(mocks.createExchange).not.toHaveBeenCalled()
      expect(mocks.fetchBalance).not.toHaveBeenCalled()
    },
  )

  it('rejects a bot outside the caller’s ownership without querying its inventory', async () => {
    mocks.single.mockResolvedValue({ data: null, error: {} })
    expect((await get()).status).toBe(404)
    expect(mocks.inventory).not.toHaveBeenCalled()
  })
})
