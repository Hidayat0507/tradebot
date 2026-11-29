/** Accepted names for the configured CCXT market. Preserve spot vs perpetual. */
export function tradingSymbolForms(pair: string, exchange: string): string[] {
  const canonical = pair.trim().toUpperCase()
  const market = /^([A-Z0-9]+)\/([A-Z0-9]+)(?::([A-Z0-9]+))?$/.exec(canonical)
  const symbols = [canonical]
  if (market) {
    const [, base, quote, settlement] = market
    if (!settlement) symbols.push(base + quote)
    if (settlement === quote) symbols.push(base + quote + '.P', `${base}/${quote}.P`)
  }
  return symbols.flatMap(symbol => [symbol, `${exchange.toUpperCase()}:${symbol}`])
}
