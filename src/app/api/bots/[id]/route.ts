import { NextRequest } from 'next/server'
import { createServiceClient } from '@/utils/supabase/server'
import type { BotFormData } from '@/lib/validations/bot'
import {
  getBotWithOwnership,
  handleApiError,
  successResponse,
  ApiError,
  parseJsonObject,
  validateBotData,
  BOT_RESPONSE_FIELDS
} from '@/app/api/_middleware/api-handler'
import { encrypt } from '@/utils/encryption'
import { logger, normalizeError } from '@/lib/logging'

// GET /api/bots/[id] - Get a specific bot's details
export async function GET(
  request: NextRequest,
  props: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await props.params;
    const { bot } = await getBotWithOwnership<Record<string, unknown> & { webhook_secret: string | null }>(
      request, id, `${BOT_RESPONSE_FIELDS}, webhook_secret`
    )
    const { webhook_secret, ...settings } = bot
    return successResponse({ ...settings, has_webhook_secret: Boolean(webhook_secret) })
  } catch (error) {
    return handleApiError(error)
  }
}

// PUT /api/bots/[id] - Update a bot's settings
export async function PUT(
  request: NextRequest,
  props: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await props.params;
    const { user } = await getBotWithOwnership(request, id)
    const payload = await parseJsonObject(request)
    if ('mode' in payload) throw new ApiError('Trading mode can only be set when creating a bot', 400)
    validateBotData(payload, { partial: true })
    const body = payload as Partial<BotFormData>

    // Prepare update data
    // Service writes bypass RLS: never copy arbitrary request fields (id/user_id).
    const { name, exchange, pair, max_position_size, stoploss_percentage,
      enabled, api_key, api_secret, password } = body
    const updateData = { name, exchange, pair, max_position_size,
      stoploss_percentage, enabled, api_key, api_secret, password,
      updated_at: new Date().toISOString() }
    
    // Encrypt API secret if provided
    if (updateData.api_secret) {
      try {
        updateData.api_secret = await encrypt(updateData.api_secret)
        logger.info('API secret encrypted successfully', { botId: id })
      } catch (encryptError) {
        logger.error('Failed to encrypt API secret', normalizeError(encryptError), { botId: id })
        throw new ApiError('Failed to encrypt API secret', 500)
      }
    }

    // Encrypt password if provided
    if (updateData.password) {
      try {
        updateData.password = await encrypt(updateData.password)
        logger.info('Password encrypted successfully', { botId: id })
      } catch (encryptError) {
        logger.error('Failed to encrypt password', normalizeError(encryptError), { botId: id })
        throw new ApiError('Failed to encrypt password', 500)
      }
    }

    const { data: updatedBot, error } = await createServiceClient()
      .from('bots')
      .update(updateData)
      .eq('id', id)
      .eq('user_id', user.id)
      .select(BOT_RESPONSE_FIELDS)
      .single()

    if (error) {
      logger.error('Failed to update bot', normalizeError(error), { botId: id, userId: user.id })
      throw new ApiError('Failed to update bot', 400)
    }

    logger.info('Bot updated successfully', { botId: id, userId: user.id })
    return successResponse(updatedBot)
  } catch (error) {
    return handleApiError(error)
  }
}

// DELETE /api/bots/[id] - Delete a bot
export async function DELETE(
  request: NextRequest,
  props: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await props.params;
    const { supabase, user } = await getBotWithOwnership(request, id)
    
    const { error } = await supabase
      .from('bots')
      .delete()
      .eq('id', id)

    if (error) {
      logger.error('Failed to delete bot', normalizeError(error), { botId: id, userId: user.id })
      throw new ApiError('Failed to delete bot', 400)
    }

    logger.info('Bot deleted successfully', { botId: id, userId: user.id })
    return successResponse(null, 204)
  } catch (error) {
    return handleApiError(error)
  }
}
