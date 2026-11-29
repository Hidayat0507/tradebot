# Trading Bot API Documentation

This document provides comprehensive documentation for the Trading Bot API, which allows you to execute trades and manage your bots programmatically.

## Table of Contents

- [Webhook API](#webhook-api)
  - [Endpoint](#endpoint)
  - [Authentication](#authentication)
  - [Required Parameters](#required-parameters)
  - [Trade Size Parameters](#trade-size-parameters)
  - [Optional Parameters](#optional-parameters)
  - [Example Requests](#example-requests)
  - [Response Format](#response-format)
  - [Error Handling](#error-handling)
- [TradingView Integration](#tradingview-integration)
- [Market Data Caching](#market-data-caching)
- [Best Practices](#best-practices)

## Webhook API

The Webhook API allows you to trigger trades from external systems like TradingView or custom trading algorithms.

### Endpoint

```
POST /api/webhook
```

### Authentication

All requests to the webhook API must include the bot's webhook secret for authentication. This secret is generated when you create a bot and can be regenerated from the bot's settings page.

### Required Parameters

| Parameter | Type | Description |
|-----------|------|-------------|
| `bot_id` | string | Your bot's unique identifier |
| `symbol` | string | Trading pair in exchange format (e.g., "BTC/USDC:USDC" for Hyperliquid) |
| `action` | string | Must be "buy" or "sell" (case-insensitive) |
| `ts` | string or number | ISO timestamp (`{{timenow}}`) or Unix seconds, within 60 seconds of server time |
| `alert_id` | string | Unique per bot and event; reuse on retries |
| `secret` | string | Your webhook secret for authentication |

### Trade Size Parameters

Specify a size with one of the following parameters, or use the bot’s default order size:

| Parameter | Type | Description |
|-----------|------|-------------|
| `order_size` | number | Percentage of available balance to use. If omitted, the bot’s configured default order size applies. |
| `amount` | number | Direct amount to trade (e.g., 0.001 BTC). Takes precedence over order_size if both are provided |

### Optional Parameters

| Parameter | Type | Description |
|-----------|------|-------------|
| `price` | number | Optional price for limit orders. If not provided, market orders will be executed at the current price |
| `strategy` | string | Optional strategy name for tracking. Useful for analyzing performance by strategy |
| `stoplossPercent` | number | Optional stoploss percentage. Sets a stop loss at the specified percentage below entry price (for BUY orders) |

### Example Requests

#### Buy with Order Size (50%)

```json
{
  "ts": "{{timenow}}",
  "alert_id": "{{strategy.order.id}}-{{timenow}}-{{strategy.order.action}}",
  "bot_id": "1F3D1863",
  "symbol": "BTC/USDC:USDC",
  "action": "BUY",
  "order_size": 50,
  "secret": "477d35eb6ad3193e314e50c81ed872c8e3267b3033bd6351000e35b49882e995"
}
```

#### Sell with Order Size (100%)

```json
{
  "ts": "{{timenow}}",
  "alert_id": "{{strategy.order.id}}-{{timenow}}-{{strategy.order.action}}",
  "bot_id": "1F3D1863",
  "symbol": "BTC/USDC:USDC",
  "action": "SELL",
  "order_size": 100,
  "secret": "477d35eb6ad3193e314e50c81ed872c8e3267b3033bd6351000e35b49882e995"
}
```

#### Buy with Direct Amount

```json
{
  "ts": "{{timenow}}",
  "alert_id": "{{strategy.order.id}}-{{timenow}}-{{strategy.order.action}}",
  "bot_id": "1F3D1863",
  "symbol": "BTC/USDC:USDC",
  "action": "BUY",
  "amount": 0.001,
  "secret": "477d35eb6ad3193e314e50c81ed872c8e3267b3033bd6351000e35b49882e995"
}
```

#### Advanced Example with Limit Price and Stoploss

```json
{
  "ts": "{{timenow}}",
  "alert_id": "{{strategy.order.id}}-{{timenow}}-{{strategy.order.action}}",
  "bot_id": "1F3D1863",
  "symbol": "ETH/USDC:USDC",
  "action": "BUY",
  "order_size": 25,
  "price": 3500,
  "strategy": "EMA Crossover",
  "stoplossPercent": 2,
  "secret": "477d35eb6ad3193e314e50c81ed872c8e3267b3033bd6351000e35b49882e995"
}
```

### Response Format

#### Successful Response

```json
{
  "success": true,
  "data": {
    "success": true,
    "trade": {
      "id": "123456",
      "user_id": "user_123",
      "bot_id": "1F3D1863",
      "external_id": "exchange_order_id_123",
      "symbol": "BTC/USDC:USDC",
      "side": "buy",
      "status": "filled",
      "size": 0.001,
      "price": 65000,
      "pnl": null
    }
  }
}
```

### Error Handling

The API returns appropriate HTTP status codes along with error messages in the response body.

#### Common Error Responses

**Authentication Error (401):**
```json
{
  "success": false,
  "error": "Invalid webhook secret"
}
```

**Not Found Error (404):**
```json
{
  "success": false,
  "error": "Bot not found"
}
```

**Validation Error (400):**
```json
{
  "success": false,
  "error": "Missing required fields: symbol, action"
}
```

**Duplicate Alert (409):**
```json
{
  "success": false,
  "error": "Duplicate alert"
}
```

**Market Error (400):**
```json
{
  "success": false,
  "error": "Failed to execute trade: Market 'INVALID/USDC:USDC' not found"
}
```

**Exchange Error (500):**
```json
{
  "success": false,
  "error": "Failed to execute trade: hyperliquid {\"status\":\"ok\",\"response\":{\"type\":\"order\",\"data\":{\"statuses\":[{\"error\":\"Order has zero size.\"}]}}}"
}
```

## TradingView Integration

### TradingView Alert Setup
1. Create a new alert in TradingView
2. In the "Alert message" field, use the following JSON template:

```json
{
  "ts": "{{timenow}}",
  "alert_id": "{{strategy.order.id}}-{{timenow}}-{{strategy.order.action}}",
  "bot_id": "YOUR_BOT_ID",
  "symbol": "{{ticker}}",
  "action": "{{strategy.order.action}}",
  "order_size": 50,
  "strategy": "{{strategy.name}}",
  "secret": "YOUR_WEBHOOK_SECRET"
}
```

3. Set the webhook URL to your server's webhook endpoint
4. Configure the alert conditions according to your trading strategy

**Note:** TradingView variables like `{{ticker}}` and `{{strategy.order.action}}` will be replaced with actual values when the alert triggers.

## Market Data Caching

The system implements a market data caching mechanism to reduce the frequency of API calls to exchanges. This improves performance and reduces the risk of rate limiting.

| Data Type | Cache Duration |
|-----------|---------------|
| Ticker data | 5 seconds |
| Order book data | 5 seconds |
| OHLCV data | 60 seconds |

This means that multiple trades executed within these time windows will use the same market data, improving performance and consistency.

## Best Practices

1. **Use Correct Symbol Format**: Always use the correct symbol format for your exchange (e.g., "BTC/USDC:USDC" for Hyperliquid)

2. **Secure Your Webhook Secret**: Keep your webhook secret secure and regenerate it if you suspect it has been compromised

3. **Handle Errors Gracefully**: Implement proper error handling in your integration to handle API errors

4. **Test in Simulation Mode**: Use the simulation mode for testing before executing real trades

5. **Monitor Rate Limits**: Be aware of exchange rate limits and avoid sending too many requests in a short period

6. **Use Order Size Wisely**: Start with smaller order sizes (25% or 50%) when testing new strategies




### Replay protection and paper execution

Set `WEBHOOK_REPLAY_WINDOW_SECONDS` to configure the allowed timestamp distance
(default 60 seconds, including future timestamps). Repeated `(bot_id, alert_id)`
returns 409. Claims remain consumed after execution or persistence failures;
reconcile uncertain orders before sending a new event ID. Apply the signals migration
before enabling this endpoint. Only the service role can access signal claims.

Set `TRADING_MODE=paper` to simulate fills without exchange calls. Tests default to
paper mode. Paper alerts require an explicit positive `price` and `amount` and
persist a trade with a `paper-` external ID. Setting the persisted `bots.mode` to `paper` also
selects simulation, even when `TRADING_MODE=live`. Apply the bot trading mode
migration before using this endpoint; existing bots default to `live`. For strategies that can emit multiple identical orders in one
second, generate a distinct event nonce instead of the example composed alert ID.

### Bot creation and paper balances

`POST /api/bots` accepts `mode` of `paper` (the default), `testnet`, or
`live`. Paper creation ignores exchange credentials. Testnet and live
creation validate credentials before saving the bot. Set a bot's trading mode
at creation. The settings update endpoint rejects attempts to change it.

Paper fills are long-only, including on perpetual pairs. A SELL on a flat
position returns HTTP 400 and creates no trade. A SELL larger than the position
fills the held quantity using FIFO cost basis. The successful response includes
`data.paperFill` with `requestedQuantity`, `filledQuantity`, and `clamped: true`.
Spot and perpetual symbols remain distinct when checking the alert against the
configured bot pair.

Assets shows the open paper position for the configured pair, valued using the
last simulated fill where the quote is USD, USDC, or USDT. The paper ledger has no
starting cash balance and uses no exchange prices or credentials.
