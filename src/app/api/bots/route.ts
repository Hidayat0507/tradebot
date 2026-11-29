import { NextRequest } from 'next/server'
import { createServiceClient } from '@/utils/supabase/server'
import { encrypt } from '@/utils/encryption';
import { randomBytes, createHash } from 'crypto';
import type { BotFormData } from '@/lib/validations/bot'
import type { Database } from '@/lib/database/schema'
import {
  getAuthenticatedUser,
  validateBotData,
  parseJsonObject,
  BOT_RESPONSE_FIELDS,
  handleApiError,
  successResponse,
  ApiError
} from '@/app/api/_middleware/api-handler';
import { logger, normalizeError } from '@/lib/logging';
import { resolveBotLimit } from '@/lib/subscriptions';
import { validateExchangeCredentials } from '@/app/api/_middleware/exchange';

type BotInsert = Database['public']['Tables']['bots']['Insert']

export async function GET(request: NextRequest) {
  try {
    const { user, supabase } = await getAuthenticatedUser(request);

    const { data: bots, error } = await supabase
      .from('bots')
      .select(BOT_RESPONSE_FIELDS)
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })

    if (error) {
      const err = normalizeError(error)
      logger.error('Failed to fetch bots', err, { userId: user.id });
      throw new ApiError('Failed to fetch bots', 500);
    }

    return successResponse(bots);
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const { user, supabase } = await getAuthenticatedUser(request);
    const body = await parseJsonObject(request)
    validateBotData(body);
    const payload = body as BotFormData;
    const mode = body.mode === undefined ? 'paper' : body.mode;
    if (mode !== 'paper' && mode !== 'testnet' && mode !== 'live') {
      throw new ApiError('Trading mode must be paper, testnet, or live', 400);
    }

    try {
      const { limit } = await resolveBotLimit(supabase, user)

      if (limit !== null) {
        const { count, error: countError } = await supabase
          .from('bots')
          .select('id', { count: 'exact', head: true })
          .eq('user_id', user.id)

        if (countError) {
          throw countError
        }

        if (typeof count === 'number' && count >= limit) {
          throw new ApiError(`Bot limit reached for your current plan (max ${limit})`, 403)
        }
      }
    } catch (error) {
      if (error instanceof ApiError) {
        throw error
      }

      const err = normalizeError(error)
      logger.error('Failed to evaluate bot limit before creation', err, { userId: user.id })
      throw new ApiError('Unable to verify bot limit', 500)
    }

    // Generate webhook secret (plaintext shown only in UI after creation) and hash for storage
    const webhookSecret = randomBytes(32).toString('hex')
    const webhookSecretHash = 'sha256:' + createHash('sha256').update(webhookSecret).digest('hex')

    const exchange = payload.exchange.toLowerCase();
    const credentials = await validateExchangeCredentials({ mode, exchange, pair: payload.pair }, {
      apiKey: body.api_key, apiSecret: body.api_secret, password: body.password,
    });
    const apiSecret = credentials.apiSecret ? await encrypt(credentials.apiSecret) : '';
    const password = credentials.password ? await encrypt(credentials.password) : undefined;

    // Prepare botData without password to satisfy TypeScript
    const botData: BotInsert = {
      user_id: user.id,
      name: payload.name,
      exchange,
      mode,
      pair: payload.pair,
      max_position_size: payload.max_position_size || 0.01,
      stoploss_percentage: payload.stoploss_percentage,
      enabled: payload.enabled || false,
      api_key: credentials.apiKey,
      api_secret: apiSecret,
      webhook_secret: webhookSecretHash,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }

    // Add password property using type assertion to bypass linter
    const botDataWithPassword: BotInsert & { password?: string } = { ...botData, ...(password ? { password } : {}) };

    const { data: bot, error } = await createServiceClient()
      .from('bots')
      .insert(botDataWithPassword)
      .select(BOT_RESPONSE_FIELDS)
      .single()

    if (error) {
      const err = normalizeError(error)
      logger.error('Failed to create bot', err, { userId: user.id });
      throw new ApiError('Failed to create bot', 500);
    }

    logger.info('Bot created successfully', { botId: bot.id, userId: user.id });
    return successResponse({ ...bot, webhook_secret: webhookSecret }, 201);
  } catch (error) {
    return handleApiError(error);
  }
}
