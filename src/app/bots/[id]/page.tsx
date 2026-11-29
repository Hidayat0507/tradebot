'use client'

import { friendlyError, requestFailure } from '@/lib/friendly-error'
import { botStatusLabel } from '@/lib/format'
import { useState, useEffect } from 'react'
import { useParams } from "next/navigation"
import { Card } from "@/components/ui/card"
import { WebhookSecretSection } from '@/components/bot/WebhookSecretSection';
import { WebhookExample } from '@/components/bot/WebhookExample'
import { ModeBadge } from '@/components/bot/ModeBadge'
import { formatOrderSizePct, modeOf, ORDER_SIZE } from '@/lib/bot-config'
import { secretDisplay, secretForExample } from '@/lib/webhook-secret-display'

type Bot = {
  mode: 'live' | 'paper' | 'testnet'
  id: string
  user_id: string
  name: string
  exchange: string
  pair: string
  max_position_size: number
  stoploss_percentage?: number
  enabled: boolean
  created_at: string
  updated_at: string
  has_webhook_secret: boolean
}

export default function BotDetailsPage() {
  const params = useParams<{ id: string }>()
  const [bot, setBot] = useState<Bot | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [freshSecret, setFreshSecret] = useState<string | null>(null)

  useEffect(() => {
    const controller = new AbortController()

    async function loadBot() {
      try {
        setLoading(true)
        setError(null)
        setFreshSecret(null)
        const response = await fetch(`/api/bots/${encodeURIComponent(params.id)}`, { signal: controller.signal })
        if (!response.ok) throw requestFailure(response.status)
        const result: { data: Bot } = await response.json()
        if (!controller.signal.aborted) setBot(result.data)
      } catch (err: unknown) {
        if (controller.signal.aborted) return
        setBot(null)
        setError(friendlyError(err, 'We could not load this bot. Refresh the page and try again.'))
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    }

    void loadBot()
    return () => controller.abort()
  }, [params.id])

  if (loading) {
    return (
      <div className="page-background">
        <div className="page-container">
          <div className="page-content">
            <div className="animate-pulse">Loading bot details...</div>
          </div>
        </div>
      </div>
    )
  }

  if (!bot) {
    return (
      <div className="page-background">
        <div className="page-container">
          <div className="page-content">
            <div role="alert" className="text-red-500">{error ?? 'This bot is no longer available. Return to your bots and try again.'}</div>
          </div>
        </div>
      </div>
    )
  }

  const secretState = secretDisplay(bot.has_webhook_secret, freshSecret)

  return (
    <div className="page-background">
      <div className="page-container">
        <div className="page-content">
          <div className="mb-8">
            <h1 className="page-title font-bold text-3xl text-gray-900 dark:text-white flex flex-wrap items-center gap-3"><span className="min-w-0 break-words">{bot.name}</span> <ModeBadge mode={modeOf(bot)} /></h1>
            <p className="page-subtitle text-lg text-gray-500 dark:text-gray-300">
              Manage your bot settings and view webhook configuration.
            </p>
          </div>

          {error && (
            <div className="mb-6 p-4 bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-800 rounded-md text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 gap-6">
            <Card className="p-4 sm:p-6 bg-white dark:bg-gray-900">
              <h2 className="text-xl font-semibold mb-4 text-gray-900 dark:text-white">Bot Configuration</h2>
              <div className="grid gap-4">
                <div className="flex justify-between items-center gap-2 py-2 border-b border-gray-100 dark:border-gray-800">
                  <span className="text-gray-600 dark:text-gray-300">Bot ID</span>
                  <span className="min-w-0 break-all text-right font-medium text-gray-900 dark:text-white">{bot.id}</span>
                </div>
                <div className="flex justify-between items-center gap-2 py-2 border-b border-gray-100 dark:border-gray-800">
                  <span className="text-gray-600 dark:text-gray-300">Trading Pair</span>
                  <span className="min-w-0 break-all text-right font-medium text-gray-900 dark:text-white">{bot.pair}</span>
                </div>
                <div className="flex justify-between items-center gap-2 py-2 border-b border-gray-100 dark:border-gray-800">
                  <span className="text-gray-600 dark:text-gray-300">Mode</span>
                  <ModeBadge mode={modeOf(bot)} />
                </div>
                <div className="flex justify-between items-center gap-2 py-2 border-b border-gray-100 dark:border-gray-800">
                  <span className="text-gray-600 dark:text-gray-300" title={ORDER_SIZE.help}>{ORDER_SIZE.label}</span>
                  <span className="font-medium text-gray-900 dark:text-white">{formatOrderSizePct(bot.max_position_size)}</span>
                </div>
                <div className="flex justify-between items-center gap-2 py-2">
                  <span className="text-gray-600 dark:text-gray-300">Status</span>
                  <span className={`px-2 py-1 text-sm font-medium rounded-full ${
                    bot.enabled
                      ? 'bg-gradient-to-r from-blue-600 to-blue-500 text-white' 
                      : 'bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-200'
                  }`}>
                    {botStatusLabel(bot.enabled)}
                  </span>
                </div>
              </div>
            </Card>

            <Card className="p-4 sm:p-6 bg-white dark:bg-gray-900">
              <h2 className="text-xl font-semibold mb-4 text-gray-900 dark:text-white">Webhook Configuration</h2>
              <WebhookExample botId={bot.id} pair={bot.pair} secret={secretState.kind === 'fresh' ? secretForExample(secretState) : undefined} />
            </Card>

            <WebhookSecretSection
              bot={bot}
              freshSecret={freshSecret}
              onSecretRegenerated={(newSecret) => setFreshSecret(newSecret)}
            />
          </div>
        </div>
      </div>
    </div>
  )
}
