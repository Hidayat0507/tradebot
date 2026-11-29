import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/database/schema'
import { saveTrade } from '@/app/api/_middleware/webhook/save-trade'

function sell(amount: number, persisted: { size: number; pnl: number } | null) {
  const alert = { bot_id: 'bot', action: 'sell' as const, symbol: 'ETH/USDC:USDC', amount }
  const row = persisted && { ...persisted, external_id: 'paper-example', symbol: alert.symbol }
  const rpc = vi.fn().mockResolvedValue({ data: row ? [row] : [], error: null })
  const select = vi.fn()
  const query = { select, eq: vi.fn(), order: vi.fn(), limit: vi.fn(), maybeSingle: vi.fn(),
    insert: vi.fn(), single: vi.fn() }
  for (const method of [select, query.eq, query.order, query.limit, query.insert]) method.mockReturnValue(query)
  query.maybeSingle.mockResolvedValue({ data: { size: 0.25, price: 2000 }, error: null })
  query.single.mockImplementation(async () => ({ data: query.insert.mock.lastCall?.[0], error: null }))
  const client = { from: () => query, rpc } as unknown as SupabaseClient<Database>
  return { trade: saveTrade(client, 'owner', 'bot', {
    id: 'paper-example', amount, price: 2500, paper: true,
  }, alert, 2500), rpc, directInsert: query.insert }
}

describe('B3 paper webhook sell persistence', () => {
  it('clamps the QA 50 ETH sell to 0.25 ETH and realizes $125', async () => {
    const { trade, rpc, directInsert } = sell(50, { size: 0.25, pnl: 125 })
    await expect(trade).resolves.toMatchObject({ size: 0.25, pnl: 125 })
    expect(rpc).toHaveBeenCalledWith('record_paper_fill', expect.objectContaining({ p_size: 50 }))
    expect(directInsert).not.toHaveBeenCalled()
  })

  it('rejects a repeated sell after the position is flat without an insert', async () => {
    const { trade, directInsert } = sell(1, null)
    await expect(trade).rejects.toMatchObject({ statusCode: 400, message: 'No paper position to sell' })
    expect(directInsert).not.toHaveBeenCalled()
  })
})
