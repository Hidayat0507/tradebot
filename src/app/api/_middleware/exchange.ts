import { createServiceClient } from '@/utils/supabase/server'
import { ApiError, getBotWithOwnership } from './api-handler'
import { encrypt } from '@/utils/encryption'
import type { SupportedExchange, Database } from '@/lib/database/schema'
import type { NextRequest } from 'next/server'
import { getExchangePlugin } from '@/lib/exchanges/registry'
import type { ResolvedExchangeCredentials } from '@/lib/exchanges/types'
import { enableTestnet } from '@/lib/exchanges/testnet'
import { credentialIssues } from '@/lib/validations/bot-mode'
import type { BotMode } from '@/lib/bot-config'

export class ExchangeError extends ApiError {
  constructor(message: string, statusCode = 500) {
    super(message, statusCode)
    this.name = 'ExchangeError'
  }
}

type BotMarket = { exchange: string; pair: string; mode: BotMode }
type CredentialInput = { apiKey?: unknown; apiSecret?: unknown; password?: unknown }

export async function validateExchangeCredentials(
  bot: BotMarket, input: CredentialInput
): Promise<ResolvedExchangeCredentials> {
  if (bot.mode === 'paper') return { apiKey: '' }
  const { apiKey, apiSecret, password } = input
  const [issue] = credentialIssues({ ...bot, api_key: apiKey, api_secret: apiSecret, password })
  if (issue) throw new ApiError(issue.message, 400)
  if (bot.mode === 'testnet' && bot.exchange.toLowerCase() === 'bitget' && !/^[^/]+\/[^:]+:[^:]+$/.test(bot.pair)) {
    throw new ApiError('Bitget testnet requires a swap or futures pair', 400)
  }
  if (process.env.TRADING_MODE === 'paper') {
    throw new ApiError('Exchange credential validation is unavailable while the server runs in paper mode', 400)
  }

  const credentials: ResolvedExchangeCredentials = {
    apiKey: typeof apiKey === 'string' ? apiKey.trim() : '',
    apiSecret: typeof apiSecret === 'string' ? apiSecret.trim() : undefined,
    password: bot.exchange.toLowerCase() === 'bitget' && typeof password === 'string' ? password.trim() : undefined,
  }
  try {
    const plugin = getExchangePlugin(bot.exchange)
    const client = await plugin.createClient(credentials, 'credential_validation')
    if (bot.mode === 'testnet') enableTestnet(client)
    await client.loadMarkets()
    const params = plugin.getBalanceParams?.(credentials, { context: 'credential_validation' })
    await client.fetchBalance(bot.mode === 'testnet' && plugin.id === 'bitget' ? { ...params, type: 'swap' } : params)
  } catch {
    // Exchange responses may include request headers or credential data.
    throw new ApiError('Could not validate exchange credentials or permissions', 400)
  }
  return credentials
}

export async function validateAndStoreCredentials(
  request: NextRequest,
  botId: string,
  apiKey: unknown,
  apiSecret: unknown,
  exchange: SupportedExchange,
  password?: unknown
): Promise<{ success: boolean; message: string }> {
  const { user, bot } = await getBotWithOwnership<BotMarket>(request, botId, 'exchange, pair, mode')
  if (exchange !== bot.exchange) throw new ApiError('Exchange must match the configured bot', 400)
  if (bot.mode === 'paper') return { success: true, message: 'Paper bots do not require exchange credentials' }

  const credentials = await validateExchangeCredentials(bot, { apiKey, apiSecret, password })
  const update: Database['public']['Tables']['bots']['Update'] = {
    api_key: credentials.apiKey,
    api_secret: credentials.apiSecret ? await encrypt(credentials.apiSecret) : '',
    ...(credentials.password ? { password: await encrypt(credentials.password) } : {}),
    updated_at: new Date().toISOString(),
  }
  const { data, error } = await createServiceClient().from('bots').update(update)
    .eq('id', botId).eq('user_id', user.id).eq('mode', bot.mode).eq('exchange', bot.exchange)
    .select('id').maybeSingle()
  if (error) throw new ApiError('Failed to store exchange credentials', 500)
  if (!data) throw new ApiError('Bot settings changed during validation; try again', 409)

  return { success: true, message: 'API validated successfully' }
}
