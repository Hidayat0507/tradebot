import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/database/schema'

const events = {
  webhook_received: { type: 'info', message: 'Webhook received' },
  webhook_rejected: { type: 'warning', message: 'Webhook rejected' },
  order_placed: { type: 'info', message: 'Order placed' },
  order_filled: { type: 'success', message: 'Order filled' },
  order_persist_failed: { type: 'error', message: 'Order placed on exchange but could not be saved. Check your exchange.' },
  order_failed: { type: 'error', message: 'Order failed' },
  paper_sell_skipped_flat: { type: 'info', message: 'Paper sell skipped because the position is flat' },
  paper_sell_clamped: { type: 'warning', message: 'Paper sell clamped to held quantity' },
} as const

export type WebhookRejectionReason =
  | 'invalid_alert' | 'disabled_bot' | 'rate_limit'
  | 'duplicate_alert' | 'invalid_order' | 'symbol_mismatch' | 'no_paper_position'

type Activity =
  | { event: 'webhook_received' | 'order_placed' | 'order_filled' | 'order_failed' }
  | { event: 'order_persist_failed'; orderReference: string }
  | { event: 'paper_sell_skipped_flat' }
  | { event: 'webhook_rejected'; reason: WebhookRejectionReason }
  | { event: 'paper_sell_clamped'; requestedQuantity: number; filledQuantity: number }

export async function recordBotActivity(
  supabase: SupabaseClient<Database>,
  bot: { id: string; user_id: string },
  activity: Activity,
): Promise<void> {
  try {
    // Construct a fixed schema here. No arbitrary payload, error text, or bot fields
    // can be copied into the message or context.
    const details = activity.event === 'webhook_rejected' ? { reason: activity.reason }
      : activity.event === 'paper_sell_clamped'
        ? { requestedQuantity: activity.requestedQuantity, filledQuantity: activity.filledQuantity }
        : activity.event === 'paper_sell_skipped_flat' ? { reason: activity.event }
        : activity.event === 'order_persist_failed' ? { orderReference: activity.orderReference } : null
    const { error } = await supabase.from('logs').insert({
      user_id: bot.user_id, bot_id: bot.id, ...events[activity.event], details,
    }).abortSignal(AbortSignal.timeout(1500))
    if (error) console.warn('Could not record bot activity')
  } catch {
    console.warn('Could not record bot activity')
  }
}
