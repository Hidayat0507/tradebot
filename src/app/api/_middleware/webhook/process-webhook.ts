import { enableTestnet } from '@/lib/exchanges/testnet';
import type { TradingViewSignal } from '@/types';
import { ApiError } from '../api-handler';
import { createExchangeClient, validateMarket } from '../exchange-middleware';
import { recordBotActivity } from '@/lib/bot-activity';
import { tradingSymbolForms } from '@/lib/trading-symbol';
import { WebhookRejection } from './rejection';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/database/schema';
import { BotData } from './execute-trade';
import { executeTrade, validateOrderSafety, isPaperMode, isTestnetMode, signalClientOrderId } from './execute-trade';
import { saveTrade } from './save-trade';

/**
 * Process webhook alert
 */
export async function processWebhookAlert(
  incoming: TradingViewSignal,
  bot: BotData,
  supabase: SupabaseClient<Database>
) {
  const pair = bot.pair?.trim()
  const symbolForms = pair ? tradingSymbolForms(pair, bot.exchange) : []
  if (!pair || !symbolForms.includes(incoming.symbol.trim().toUpperCase())) {
    throw new WebhookRejection('Alert symbol must match the configured bot pair', 400, 'symbol_mismatch')
  }
  const alert = { ...incoming, symbol: pair }
  let acceptedOrderReference: string | undefined
  try {
    if (isPaperMode(bot)) {
      // No client construction, market lookup, balance fetch, or external price feed.
      const { order, calculatedAmount } = await executeTrade(
        {} as Parameters<typeof executeTrade>[0], alert, alert.price ?? 0, bot
      );
      const trade = await saveTrade(supabase, bot.user_id, bot.id, order, alert, alert.price!, calculatedAmount, symbolForms);
      await recordBotActivity(supabase, bot, { event: 'order_placed' });
      await recordBotActivity(supabase, bot, { event: 'order_filled' });
      if (alert.action === 'sell' && trade.size < calculatedAmount) {
        await recordBotActivity(supabase, bot, {
          event: 'paper_sell_clamped', requestedQuantity: calculatedAmount, filledQuantity: trade.size,
        });
      }
      return trade;
    }

    validateOrderSafety(alert, bot);

    // Create exchange client with proper credentials
    const exchange_client = await createExchangeClient(bot.exchange, {
      apiKey: bot.api_key,
      apiSecret: bot.api_secret,
      password: bot.password
    });

    const testnet = isTestnetMode(bot);
    if (testnet) enableTestnet(exchange_client);

    // Validate market and get current price
    const isValidMarket = testnet
      ? (await exchange_client.fetchMarkets()).some(market => market.symbol === alert.symbol)
      : await validateMarket(exchange_client, alert.symbol);
    if (!isValidMarket) {
      throw new ApiError(`Invalid market: ${alert.symbol}`, 400);
    }

    // Safety decisions require a fresh ticker, not a cached or alert supplied price.
    const ticker = await exchange_client.fetchTicker(pair);
    const tradePrice = ticker.last;
    if (tradePrice === undefined || !Number.isFinite(tradePrice) || tradePrice <= 0) {
      throw new ApiError('Could not determine trade price', 400);
    }

    // Execute trade
    const { order, calculatedAmount } = await executeTrade(exchange_client, alert, tradePrice, { ...bot, pair });

    const hasFill = order.status === 'closed' || (order.filled ?? 0) > 0;
    const endedWithoutFill = !hasFill && (order.status === 'rejected' || order.status === 'canceled' || order.status === 'expired');
    if (endedWithoutFill) throw new ApiError('Order rejected by exchange', 502);

    const clientOrderReference = alert.alert_id && signalClientOrderId(bot.id, alert.alert_id, bot.exchange);
    acceptedOrderReference = typeof order.id === 'string' && /^[A-Za-z0-9_.:-]{1,128}$/.test(order.id)
      ? order.id
      : clientOrderReference || 'unavailable';
    await recordBotActivity(supabase, bot, { event: 'order_placed' });
    const trade = await saveTrade(supabase, bot.user_id, bot.id, order, alert, tradePrice, calculatedAmount);
    acceptedOrderReference = undefined;
    if (hasFill) {
      await recordBotActivity(supabase, bot, { event: 'order_filled' });
    }
    return trade;
  } catch (error) {
    if (acceptedOrderReference) {
      const message = 'Order placed on exchange but could not be saved';
      console.error(message, { botId: bot.id, orderReference: acceptedOrderReference });
      await recordBotActivity(supabase, bot, { event: 'order_persist_failed', orderReference: acceptedOrderReference });
      throw new ApiError(`${message}. Check your exchange before retrying.`, 500);
    }
    if (!(error instanceof ApiError) || error.statusCode >= 500) {
      await recordBotActivity(supabase, bot, { event: 'order_failed' });
    }
    throw error;
  }
}
