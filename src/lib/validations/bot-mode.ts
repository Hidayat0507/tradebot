import type { BotMode } from '@/lib/bot-config'

type CredentialField = 'api_key' | 'api_secret' | 'password'

export function credentialIssues(bot: { mode: BotMode; exchange: string } & Partial<Record<CredentialField, unknown>>) {
  const issues: { field: CredentialField; message: string }[] = []
  if (bot.mode === 'paper') return issues
  const present = (field: CredentialField) => {
    const value = bot[field]
    return typeof value === 'string' ? value.trim() : ''
  }
  const wallet = present('api_key')
  const secret = present('api_secret')
  const bitget = bot.exchange.toLowerCase() === 'bitget'
  if (!wallet) issues.push({ field: 'api_key', message: bitget ? 'API Key is required' : 'Wallet address is required' })
  if (!secret) issues.push({ field: 'api_secret', message: bitget ? 'API Secret is required for Bitget' : 'API wallet private key is required' })
  if (bitget && !present('password')) issues.push({ field: 'password', message: 'API passphrase is required for Bitget' })
  if (!bitget && bot.mode === 'testnet') {
    if (wallet && !/^0x[0-9a-f]{40}$/i.test(wallet)) issues.push({ field: 'api_key', message: 'Enter a valid Hyperliquid Testnet wallet address' })
    if (secret && !/^(?:0x)?[0-9a-f]{64}$/i.test(secret)) issues.push({ field: 'api_secret', message: 'Enter the Hyperliquid Testnet agent private key' })
  }
  return issues
}
