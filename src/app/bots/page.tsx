'use client'

import { EmptyState } from '@/components/empty-state'
import { friendlyError } from '@/lib/friendly-error'
import { useState, useEffect, useCallback, useRef } from 'react'
import Link from 'next/link'
import { createClient } from '@/utils/supabase/client'
import { Button } from "@/components/ui/button"
import { ModeBadge } from '@/components/bot/ModeBadge'
import { formatOrderSizePct, modeOf, ORDER_SIZE } from '@/lib/bot-config'
import { botStatusLabel } from '@/lib/format'

type Bot = {
  mode?: 'live' | 'paper' | 'testnet'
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
}

export default function BotsPage() {
  const [bots, setBots] = useState<Bot[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [showDeleteDialog, setShowDeleteDialog] = useState<string | null>(null)
  const deleteDialog = useRef<HTMLDialogElement>(null)
  const supabase = createClient()

  const handleError = useCallback((err: unknown) => {
    const message = friendlyError(err, 'We could not update or load your bots. Please try again.')
    setError(message)
  }, [])

  const loadBots = useCallback(async () => {
    try {
      setError(null)
      const { data, error: loadError } = await supabase
        .from('bots')
        .select('id, user_id, name, exchange, pair, max_position_size, stoploss_percentage, enabled, mode, created_at, updated_at')
        .order('created_at', { ascending: false })

      if (loadError) throw loadError
      setBots(data || [])
    } catch (err) {
      handleError(err)
    } finally {
      setLoading(false)
    }
  }, [handleError, supabase])

  useEffect(() => {
    loadBots()
  }, [loadBots])

  async function handleToggleBot(bot: Bot) {
    try {
      setError(null)
      const { error: toggleError } = await supabase
        .from('bots')
        .update({ enabled: !bot.enabled })
        .eq('id', bot.id)

      if (toggleError) throw toggleError
      await loadBots() // Reload the list
    } catch (err) {
      handleError(err)
    }
  }

  function confirmDelete(botId: string) {
    setError(null)
    setShowDeleteDialog(botId)
    deleteDialog.current?.showModal()
  }

  async function handleDeleteBot(botId: string) {
    try {
      setError(null)
      const { error: deleteError } = await supabase
        .from('bots')
        .delete()
        .eq('id', botId)

      if (deleteError) throw deleteError
      deleteDialog.current?.close()
      await loadBots()
    } catch (err) {
      handleError(err)
    }
  }

  if (loading) {
    return <div className="p-4">Loading bots...</div>
  }

  return (
    <div className="page-container">
      <div className="flex items-center justify-between mb-8">
        <h1 className="text-2xl font-bold">Your Bots</h1>
        <Button asChild size="sm"><Link href="/bots/create">+ Create bot</Link></Button>
      </div>

      {error && (
        <div className="mb-6 p-4 bg-red-50 border border-red-200 rounded-md text-red-700">
          <p role="alert">{error}</p>
          <Button variant="outline" size="sm" className="mt-3" onClick={loadBots}>Try again</Button>
        </div>
      )}

      {!error && bots.length === 0 && <EmptyState title="Create your first bot" description="Choose a trading pair and connect your exchange. Your bot starts paused so you can review it first." createBot />}
      {bots.length > 0 && <>
      <ul className="md:hidden space-y-3" aria-label="Bots">
        {bots.map(bot => (
          <li key={bot.id} className="rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 p-4">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="font-medium text-gray-900 dark:text-gray-100 break-words">{bot.name}</p>
                <p className="text-sm text-gray-600 dark:text-gray-300">{bot.exchange} · {bot.pair}</p>
              </div>
              <ModeBadge mode={modeOf(bot)} />
            </div>
            <dl className="mt-3 grid grid-cols-3 gap-2 text-sm">
              <div><dt className="text-xs text-gray-500 dark:text-gray-400">Order size</dt><dd>{formatOrderSizePct(bot.max_position_size)}</dd></div>
              <div><dt className="text-xs text-gray-500 dark:text-gray-400">Stoploss</dt><dd>{bot.stoploss_percentage ? `${bot.stoploss_percentage}%` : '-'}</dd></div>
              <div><dt className="text-xs text-gray-500 dark:text-gray-400">Status</dt><dd>{botStatusLabel(bot.enabled)}</dd></div>
            </dl>
            <div className="mt-3 grid grid-cols-3 gap-2">
              <Button asChild variant="default" size="sm"><Link href={`/bots/${bot.id}`}>View</Link></Button>
              <Button variant={bot.enabled ? "secondary" : "primary"} size="sm" onClick={() => handleToggleBot(bot)}>{bot.enabled ? 'Pause' : 'Activate'}</Button>
              <Button variant="destructive" size="sm" onClick={() => confirmDelete(bot.id)} aria-label={`Delete ${bot.name}`}>Delete</Button>
            </div>
          </li>
        ))}
      </ul>

      <div className="hidden md:block rounded-lg border border-gray-200 dark:border-gray-700 overflow-x-auto">
        <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
          <thead className="bg-gray-50 dark:bg-gray-800">
            <tr>
              <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">Name</th>
              <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">Exchange</th>
              <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">Pair</th>
              <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">Order size</th>
              <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">Stoploss</th>
              <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">Status</th>
              <th className="px-6 py-3 text-right text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">Actions</th>
            </tr>
          </thead>
          <tbody className="bg-white dark:bg-gray-900 divide-y divide-gray-200 dark:divide-gray-700">
            {bots.map(bot => (
              <tr key={bot.id} className="hover:bg-gray-50 dark:hover:bg-gray-800">
                <td className="px-6 py-4 whitespace-nowrap text-sm font-medium text-gray-900 dark:text-gray-100">{bot.name} <ModeBadge mode={modeOf(bot)} className="ml-2" /></td>
                <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500 dark:text-gray-400">{bot.exchange}</td>
                <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500 dark:text-gray-400">{bot.pair}</td>
                <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500 dark:text-gray-400" title={ORDER_SIZE.help}>{formatOrderSizePct(bot.max_position_size)}</td>
                <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500 dark:text-gray-400">
                  {bot.stoploss_percentage ? `${bot.stoploss_percentage}%` : '-'}
                </td>
                <td className="px-6 py-4 whitespace-nowrap">
                  <span className={`px-2 py-1 text-xs font-medium rounded-full ${
                    bot.enabled 
                      ? 'bg-gradient-to-r from-blue-600 to-blue-500 text-white' 
                      : 'bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-200'
                  }`}>
                    {botStatusLabel(bot.enabled)}
                  </span>
                </td>
                <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-medium">
                  <div className="flex justify-end gap-2">
                    <Link href={`/bots/${bot.id}`}>
                      <Button variant="default" size="sm">View</Button>
                    </Link>
                    <Button 
                      variant={bot.enabled ? "secondary" : "primary"}
                      size="sm"
                      onClick={() => handleToggleBot(bot)}
                    >
                      {bot.enabled ? 'Pause' : 'Activate'}
                    </Button>
                    <Button 
                      variant="destructive"
                      size="sm"
                      onClick={() => confirmDelete(bot.id)}
                      aria-label={`Delete ${bot.name}`}
                    >
                      Delete
                    </Button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      </>}

      <dialog
        ref={deleteDialog}
        aria-labelledby="delete-bot-title"
        aria-describedby="delete-bot-description"
        onClose={() => setShowDeleteDialog(null)}
        className="m-auto w-[calc(100%_-_2rem)] max-w-sm rounded-lg border border-gray-200 bg-white p-6 text-gray-900 backdrop:bg-black/50 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100"
      >
        <h2 id="delete-bot-title" className="mb-2 text-lg font-medium">Delete Bot</h2>
        <p id="delete-bot-description" className="mb-4 text-gray-500 dark:text-gray-400">
          Are you sure you want to delete this bot? This action cannot be undone.
        </p>
        {error && <p role="alert" className="mb-4 text-red-600 dark:text-red-300">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" onClick={() => deleteDialog.current?.close()}>Cancel</Button>
          <Button
            type="button"
            variant="destructive"
            onClick={() => { if (showDeleteDialog) void handleDeleteBot(showDeleteDialog) }}
          >
            Delete
          </Button>
        </div>
      </dialog>
    </div>
  )
}
