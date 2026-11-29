import type { NextRequest } from 'next/server'
import { ApiError, getAuthenticatedUser, handleApiError, successResponse } from '@/app/api/_middleware/api-handler'
import { createExchangeClient, fetchBalance, resolveExchangeCredentials } from '@/app/api/_middleware/exchange-middleware'
import { getExchangePlugin } from '@/lib/exchanges/registry'
import { enableTestnet } from '@/lib/exchanges/testnet'
import { isPaperMode } from '@/lib/bot-config'
import { tradingSymbolForms } from '@/lib/trading-symbol'
import { createServiceClient } from '@/utils/supabase/server'

export async function GET(request: NextRequest) {
  try {
    const botId = request.nextUrl.searchParams.get('botId')
    if (!botId) throw new ApiError('Bot ID required', 400)

    const { user, supabase } = await getAuthenticatedUser(request)
    const { data: bot, error } = await supabase.from('bots').select('exchange, pair, mode')
      .eq('id', botId).eq('user_id', user.id).single()
    if (error || !bot) throw new ApiError('Bot not found', 404)

    if (isPaperMode(bot)) {
      const { data, error: inventoryError } = await createServiceClient().rpc('paper_inventory', {
        p_bot_id: botId, p_user_id: user.id, p_symbols: tradingSymbolForms(bot.pair, bot.exchange),
        p_size: 0, p_price: 0,
      })
      if (inventoryError || !data?.length) throw new ApiError('Failed to load paper balance', 500)
      const [base, quote] = bot.pair.trim().split(':')[0].toUpperCase().split('/')
      const { open_size: size, last_price: price } = data[0]
      const amounts = size > 0 ? { [base]: size } : {}
      return successResponse({
        mode: 'paper',
        balance: { total: amounts, free: amounts, used: {} },
        prices: price !== null && ['USD', 'USDT', 'USDC'].includes(quote) ? { [base]: price } : {},
      })
    }

    const { data: stored, error: credentialError } = await supabase.from('bots').select('api_key, api_secret, password')
      .eq('id', botId).eq('user_id', user.id).eq('exchange', bot.exchange).eq('mode', bot.mode).single()
    if (credentialError || !stored) throw new ApiError('Bot not found', 404)
    const plugin = getExchangePlugin(bot.exchange)
    if (!stored.api_key) throw new ApiError('Please add an API key to your bot to fetch balance', 400)
    if (plugin.requiredCredentials.includes('apiSecret') && !stored.api_secret) {
      throw new ApiError('Please add an API secret to your bot to fetch balance', 400)
    }
    if (plugin.requiredCredentials.includes('password') && !stored.password) {
      throw new ApiError('Your exchange requires an API passphrase to fetch balance', 400)
    }

    const credentials = { apiKey: stored.api_key, apiSecret: stored.api_secret, password: stored.password }
    const exchange = await createExchangeClient(bot.exchange, credentials)
    if (bot.mode === 'testnet') enableTestnet(exchange)
    const resolved = await resolveExchangeCredentials(bot.exchange, credentials)
    if (!resolved) throw new ApiError('Missing exchange credentials', 400)
    const options = bot.mode === 'testnet' && bot.exchange === 'bitget' ? { type: 'swap' } : undefined
    const balance = await fetchBalance(exchange, bot.exchange, resolved, options)
    return successResponse({ mode: bot.mode, balance })
  } catch (error) {
    return handleApiError(error instanceof ApiError ? error : new ApiError('Failed to fetch balance', 500))
  }
}
