import type { WebhookRejectionReason } from '@/lib/bot-activity'
import { ApiError } from '../api-handler'

export class WebhookRejection extends ApiError {
  constructor(message: string, statusCode: number, public readonly reason: WebhookRejectionReason) {
    super(message, statusCode)
  }
}
