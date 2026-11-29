import { rateLimiter, requestIp, rateLimitResponse } from '@/lib/rate-limit';
import { NextRequest } from 'next/server';
import { createHash, timingSafeEqual } from 'crypto';
export const runtime = 'nodejs';
import { ApiError } from '@/app/api/_middleware/api-handler';
import { 
  handleApiError,
  parseJsonObject,
  successResponse
} from '@/app/api/_middleware/api-handler';
import { 
  validateWebhookAlert,
  processWebhookAlert
} from '@/app/api/_middleware/webhook';
import { createServiceClient } from '@/utils/supabase/server';
import { logger, normalizeError } from '@/lib/logging';

export async function POST(request: NextRequest) {
  try {
    if (!await rateLimiter.consume(`webhook:ip:${requestIp(request)}`, 60, 60000)) return rateLimitResponse();
    // Parse and validate the alert (avoid logging raw payload)
    const data = await parseJsonObject(request);
    const alert = validateWebhookAlert(data);


    // Log the incoming request for debugging
    logger.debug('Validated webhook alert', {
      botId: alert.bot_id,
      botIdType: typeof alert.bot_id,
      botIdLength: alert.bot_id.length,
      symbol: alert.symbol,
      action: alert.action
    });

    // Initialize Supabase clients
    const serviceClient = createServiceClient();

    // Minimal log before database query
    logger.debug('Querying database for bot');
    
    // Try exact match first
    // Single trimmed-ID lookup to reduce latency
    const trimmedId = alert.bot_id.trim();
    const { data: bot, error } = await serviceClient
      .from('bots')
      .select('id, exchange, api_key, api_secret, password, enabled, user_id, webhook_secret, name, pair, max_position_size, mode')
      .eq('id', trimmedId)
      .single();
    

    if (error || !bot) {
      // Minimal log of not found (avoid echoing attacker-provided identifiers)
      logger.warn('Bot not found');
      throw new ApiError('Bot not found', 404);
    }

    logger.info('Bot found for webhook', { id: bot.id, name: bot.name, exchange: bot.exchange });

    // Enforce enabled flag
    if ((bot as any).enabled === false) {
      logger.warn('Bot is disabled; rejecting webhook', { botId: bot.id });
      throw new ApiError('Bot is disabled', 403);
    }

    // Verify webhook secret
    // Verify webhook secret (supports hashed-at-rest with 'sha256:' prefix)
    const provided = String(data.secret || '');
    const stored = String(bot.webhook_secret || '');
    let validSecret = false;
    try {
      if (stored.startsWith('sha256:')) {
        const storedHex = stored.slice(7);
        const providedHash = createHash('sha256').update(provided).digest('hex');
        const a = Buffer.from(providedHash, 'hex');
        const b = Buffer.from(storedHex, 'hex');
        validSecret = a.length === b.length && timingSafeEqual(a, b);
      } else {
        const a = createHash('sha256').update(provided).digest();
        const b = createHash('sha256').update(stored).digest();
        validSecret = a.length === b.length && timingSafeEqual(a, b);
      }
    } catch {
      validSecret = false;
    }
    if (!stored || !provided || !validSecret) {
      logger.warn('Invalid webhook secret');
      throw new ApiError('Invalid webhook secret', 401);
    }

    // Per-bot budget only after auth, so a caller without the secret cannot starve a bot.
    if (!await rateLimiter.consume(`webhook:bot:${bot.id}`, 30, 60000)) return rateLimitResponse();

    logger.info('Webhook secret verified, processing alert', { botId: bot.id });

    // Claim durably before any exchange work. Never release a claim after failure:
    // the exchange may have accepted an order even if its response was lost.
    const { error: signalError } = await serviceClient.from('signals').insert({
      bot_id: bot.id,
      alert_id: alert.alert_id!,
      ts: alert.ts!,
    });
    if (signalError?.code === '23505') throw new ApiError('Duplicate alert', 409);
    if (signalError) throw new ApiError('Failed to record signal', 500);

    // max_position_size is an absolute base-currency cap, not a percentage.
    const trade = await processWebhookAlert(alert, bot, serviceClient);

    const requestedQuantity = alert.amount;
    const paperFill = trade.external_id.startsWith('paper-') && alert.action === 'sell'
      && requestedQuantity !== undefined && trade.size < requestedQuantity
      ? { requestedQuantity, filledQuantity: trade.size, clamped: true }
      : undefined;
    return successResponse({ success: true, trade, paperFill });
  } catch (error) {
    logger.error('Failed to process webhook', normalizeError(error));
    return handleApiError(error);
  }
}
    
