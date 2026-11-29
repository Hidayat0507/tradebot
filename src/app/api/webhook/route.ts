import { rateLimiter, requestIp, rateLimitResponse } from '@/lib/rate-limit'
import { NextRequest } from 'next/server'
import { createHash, timingSafeEqual } from 'crypto'
import { ApiError, handleApiError, parseJsonObject, successResponse } from '@/app/api/_middleware/api-handler'
import { validateWebhookAlert, processWebhookAlert } from '@/app/api/_middleware/webhook'
import { WebhookRejection } from '@/app/api/_middleware/webhook/rejection'
import { createServiceClient } from '@/utils/supabase/server'
import { recordBotActivity } from '@/lib/bot-activity'

export const runtime = 'nodejs'

type Service = ReturnType<typeof createServiceClient>
type BotOwner = { id: string; user_id: string }

function verifySecret(provided: unknown, stored: string): boolean {
  if (typeof provided !== 'string' || !provided || !stored) return false
  const actual = createHash('sha256').update(provided).digest()
  const expected = stored.startsWith('sha256:')
    ? Buffer.from(stored.slice(7), 'hex')
    : createHash('sha256').update(stored).digest()
  return expected.length === actual.length && timingSafeEqual(actual, expected)
}

async function logInvalidAlert(botId: unknown) {
  // Without a known bot there is no owner to associate with an invalid request.
  if (typeof botId !== 'string' || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(botId.trim())) return
  try {
    const service = createServiceClient()
    const { data, error } = await service.from('bots').select('id, user_id').eq('id', botId.trim()).maybeSingle()
    if (error) { console.warn('Could not resolve bot activity owner'); return }
    if (!data) return
    await recordBotActivity(service, data, { event: 'webhook_received' })
    await recordBotActivity(service, data, { event: 'webhook_rejected', reason: 'invalid_alert' })
  } catch {
    console.warn('Could not resolve bot activity owner')
  }
}

export async function POST(request: NextRequest) {
  let activity: { service: Service; bot: BotOwner } | undefined
  let claimed = false
  try {
    if (!await rateLimiter.consume(`webhook:ip:${requestIp(request)}`, 60, 60000)) return rateLimitResponse()
    const data = await parseJsonObject(request)
    let alert: ReturnType<typeof validateWebhookAlert>
    try {
      alert = validateWebhookAlert(data)
    } catch (error) {
      await logInvalidAlert(data.bot_id)
      throw error
    }

    const service = createServiceClient()
    const { data: bot, error } = await service
      .from('bots')
      .select('id, exchange, api_key, api_secret, password, enabled, user_id, webhook_secret, name, pair, max_position_size, mode')
      .eq('id', alert.bot_id.trim())
      .single()
    if (error || !bot) throw new ApiError('Bot not found', 404)

    activity = { service, bot }
    await recordBotActivity(service, bot, { event: 'webhook_received' })
    if (bot.enabled === false) throw new WebhookRejection('Bot is disabled', 403, 'disabled_bot')
    if (!verifySecret(data.secret, bot.webhook_secret)) {
      throw new WebhookRejection('Invalid webhook secret', 401, 'invalid_secret')
    }

    // Per-bot budget only after auth, so a caller without the secret cannot starve a bot.
    if (!await rateLimiter.consume(`webhook:bot:${bot.id}`, 30, 60000)) {
      await recordBotActivity(service, bot, { event: 'webhook_rejected', reason: 'rate_limit' })
      return rateLimitResponse()
    }

    // Never release a claim after failure: an exchange response can be lost.
    const { error: signalError } = await service.from('signals').insert({
      bot_id: bot.id,
      alert_id: alert.alert_id!,
      ts: alert.ts!,
    })
    if (signalError?.code === '23505') throw new WebhookRejection('Duplicate alert', 409, 'duplicate_alert')
    if (signalError) throw new ApiError('Failed to record signal', 500)
    claimed = true

    const trade = await processWebhookAlert(alert, bot, service)
    const requestedQuantity = alert.amount
    const paperFill = trade.external_id.startsWith('paper-') && alert.action === 'sell'
      && requestedQuantity !== undefined && trade.size < requestedQuantity
      ? { requestedQuantity, filledQuantity: trade.size, clamped: true }
      : undefined
    return successResponse({ success: true, trade, paperFill })
  } catch (error) {
    if (activity && error instanceof ApiError && error.statusCode < 500) {
      const reason = error instanceof WebhookRejection ? error.reason : 'invalid_order'
      await recordBotActivity(activity.service, activity.bot, { event: 'webhook_rejected', reason })
    } else if (activity && !claimed) {
      await recordBotActivity(activity.service, activity.bot, { event: 'order_failed' })
    }
    return handleApiError(error instanceof ApiError ? error : new ApiError('Failed to process webhook', 500))
  }
}
