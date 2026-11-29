import { NextResponse, type NextRequest } from 'next/server'
import { validateAndStoreCredentials } from '@/app/api/_middleware/exchange'
import { ApiError, handleApiError, parseJsonObject } from '@/app/api/_middleware/api-handler'

export async function POST(request: NextRequest) {
  try {
    const { apiKey, apiSecret, exchange, botId, password } = await parseJsonObject(request)
    if (exchange !== 'hyperliquid' && exchange !== 'bitget') throw new ApiError('Valid exchange is required', 400)
    if (typeof botId !== 'string' || !botId) throw new ApiError('Bot ID is required', 400)
    return NextResponse.json(await validateAndStoreCredentials(request, botId, apiKey, apiSecret, exchange, password))
  } catch (error) {
    return handleApiError(error instanceof ApiError ? error : new ApiError('Failed to validate exchange credentials', 500))
  }
}
