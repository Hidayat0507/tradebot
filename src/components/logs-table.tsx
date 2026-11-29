'use client'

import { EmptyState } from '@/components/empty-state'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { formatDateTime } from '@/lib/format'
import { useState } from 'react'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import { Search, RefreshCcw } from 'lucide-react'
import { cn } from "@/lib/utils"

export type LogEntry = {
  id: string
  botId: string
  botName: string
  timestamp: string
  type: 'info' | 'warning' | 'error' | 'success'
  message: string
  details?: Record<string, unknown>
}

const rejectionLabels: Record<string, string> = {
  invalid_alert: 'Invalid alert',
  disabled_bot: 'Bot is stopped',
  invalid_secret: 'Invalid webhook secret',
  rate_limit: 'Rate limit reached',
  duplicate_alert: 'Duplicate alert',
  invalid_order: 'Invalid order',
  symbol_mismatch: 'Symbol differs from the bot pair',
  no_paper_position: 'No paper position to sell',
}

function describeActivity(details: LogEntry['details']) {
  if (typeof details?.reason === 'string' && Object.prototype.hasOwnProperty.call(rejectionLabels, details.reason)) {
    return rejectionLabels[details.reason]
  }
  if (typeof details?.requestedQuantity === 'number' && typeof details.filledQuantity === 'number') {
    return `Requested ${details.requestedQuantity}, filled ${details.filledQuantity}`
  }
}

interface LogsTableProps {
  error?: string | null
  logs: LogEntry[]
  isLoading?: boolean
  onRefresh?: () => void
}

export default function LogsTable({ logs, isLoading, onRefresh, error }: LogsTableProps) {
  const [filter, setFilter] = useState('')
  const [typeFilter, setTypeFilter] = useState<string>('all')

  const filteredLogs = logs.filter(log => {
    const matchesSearch = 
      log.message.toLowerCase().includes(filter.toLowerCase()) ||
      log.botName.toLowerCase().includes(filter.toLowerCase())
    
    const matchesType = typeFilter === 'all' || log.type === typeFilter

    return matchesSearch && matchesType
  })

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row gap-4">
        <div className="relative flex-1">
          <Search className="absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            aria-label="Search logs"
            placeholder="Search logs..."
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            className="pl-8"
          />
        </div>
        <Select
          defaultValue="all"
          value={typeFilter}
          onValueChange={setTypeFilter}
        >
          <SelectTrigger aria-label="Filter logs by type" className="w-full sm:w-[180px]">
            <SelectValue>
              {typeFilter === 'all' ? 'All Types' : typeFilter.charAt(0).toUpperCase() + typeFilter.slice(1)}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Types</SelectItem>
            <SelectItem value="info">Info</SelectItem>
            <SelectItem value="warning">Warning</SelectItem>
            <SelectItem value="error">Error</SelectItem>
            <SelectItem value="success">Success</SelectItem>
          </SelectContent>
        </Select>
        <Button
          variant="default"
          size="sm"
          onClick={onRefresh}
          disabled={isLoading}
          className="h-10 w-10 shrink-0"
          aria-label="Refresh logs"
        >
          <RefreshCcw className="h-4 w-4" aria-hidden />
        </Button>
      </div>

      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      {isLoading ? <p role="status" className="py-6 text-center text-sm">Loading activity logs…</p>
        : !error && filteredLogs.length === 0 ? <EmptyState title={logs.length ? 'No matching logs' : 'No activity yet'} description={logs.length ? 'Try a different search or log type.' : 'Activity will appear here when your bots receive alerts.'} />
        : !error && <div className="rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Timestamp</TableHead>
              <TableHead>Bot</TableHead>
              <TableHead>Type</TableHead>
              <TableHead className="w-[40%]">Message</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filteredLogs.length === 0 ? (
              <TableRow>
                <TableCell colSpan={4} className="text-center text-muted-foreground h-32">
                  No logs found
                </TableCell>
              </TableRow>
            ) : (
              filteredLogs.map((log) => (
                <TableRow key={log.id}>
                  <TableCell className="font-mono">
                    {formatDateTime(log.timestamp)}
                  </TableCell>
                  <TableCell>{log.botName}</TableCell>
                  <TableCell>
                    <span className={cn(
                      "inline-flex items-center rounded-full px-2 py-1 text-xs font-medium ring-1 ring-inset",
                      {
                        'bg-blue-50 text-blue-700 ring-blue-700/10 dark:bg-blue-400/10 dark:text-blue-400 dark:ring-blue-400/20': log.type === 'info',
                        'bg-yellow-50 text-yellow-700 ring-yellow-700/10 dark:bg-yellow-400/10 dark:text-yellow-400 dark:ring-yellow-400/20': log.type === 'warning',
                        'bg-red-50 text-red-700 ring-red-700/10 dark:bg-red-400/10 dark:text-red-400 dark:ring-red-400/20': log.type === 'error',
                        'bg-green-50 text-green-700 ring-green-700/10 dark:bg-green-400/10 dark:text-green-400 dark:ring-green-400/20': log.type === 'success',
                      }
                    )}>
                      {log.type}
                    </span>
                  </TableCell>
                  <TableCell className="font-mono">
                    {log.message}
                    <div className="text-xs text-muted-foreground">{describeActivity(log.details)}</div>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>}
    </div>
  )
}
