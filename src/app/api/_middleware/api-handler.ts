import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/utils/supabase/server';
import type { SupportedExchange } from '@/lib/database/schema';
export const runtime = 'nodejs';
import { logger, normalizeError } from '@/lib/logging';
import { listEnabledExchanges } from '@/lib/exchanges/registry';
import { BOT_NAME_MAX_LENGTH, ORDER_SIZE, STOP_LOSS } from '@/lib/bot-config';

export class ApiError extends Error {
  constructor(
    message: string,
    public statusCode: number = 500,
    public data?: unknown
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** Read an object without returning parser diagnostics to the caller. */
export async function parseJsonObject(request: NextRequest): Promise<Record<string, unknown>> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new ApiError('Invalid JSON body', 400);
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new ApiError('Invalid JSON body', 400);
  }
  return body as Record<string, unknown>;
}

/**
 * Validate required fields and optional custom validations
 */
export function validateFields<
  T extends Record<string, unknown> = Record<string, unknown>
>(
  data: T, 
  requiredFields: string[], 
  customValidators?: Record<string, (value: unknown) => boolean | string>
) {
  // Check for required fields
  for (const field of requiredFields) {
    if (data[field] === undefined || data[field] === null || data[field] === '') {
      throw new ApiError(`Missing required field: ${field}`, 400);
    }
  }
  
  // Run custom validators if provided
  if (customValidators) {
    for (const [field, validator] of Object.entries(customValidators)) {
      if (data[field] !== undefined) {
        const result = validator(data[field]);
        if (result !== true) {
          const errorMessage = typeof result === 'string' 
            ? result 
            : `Invalid value for field: ${field}`;
          throw new ApiError(errorMessage, 400);
        }
      }
    }
  }
  
  return true;
}

/**
 * Get authenticated user and Supabase client
 */
export async function getAuthenticatedUser(request: NextRequest) {
  const supabase = await createClient(request);
  const { data: { user }, error } = await supabase.auth.getUser();
  
  if (error || !user) {
    throw new ApiError('Unauthorized', 401);
  }
  
  return { user, supabase };
}

/**
 * Get resource with ownership check
 */
export async function getResourceWithOwnership<Row extends object = Record<string, unknown>>(
  request: NextRequest,
  table: string,
  id: string,
  fields: string = '*'
) {
  const { user, supabase } = await getAuthenticatedUser(request);
  
  const { data, error } = await supabase
    .from(table)
    .select(fields)
    .eq('id', id)
    .eq('user_id', user.id)
    .single<Row>();
  
  if (error || !data) {
    const resourceName = table.charAt(0).toUpperCase() + table.slice(1, -1); // Convert 'bots' to 'Bot'
    throw new ApiError(`${resourceName} not found`, 404);
  }
  
  return { resource: data, user, supabase };
}

export const BOT_RESPONSE_FIELDS = 'id, user_id, name, exchange, pair, max_position_size, stoploss_percentage, enabled, mode, created_at, updated_at';

/**
 * Get bot with ownership check
 */
export async function getBotWithOwnership<Bot extends object = { id: string }>(
  request: NextRequest,
  botId: string,
  fields: string = 'id'
) {
  const { resource: bot, user, supabase } = await getResourceWithOwnership<Bot>(
    request, 
    'bots', 
    botId, 
    fields
  );
  
  return { bot, user, supabase };
}

/**
 * Validate bot data
 */
const enabledExchangeSet = new Set<SupportedExchange>(
  listEnabledExchanges().map((plugin) => plugin.id)
);

/** Validate supplied default order sizes for both creation and partial updates. */
export function validateBotOrderSize(data: { max_position_size?: unknown }) {
  const value = data.max_position_size
  if (value === undefined) return
  if (typeof value !== 'number' || !Number.isFinite(value) || value < ORDER_SIZE.min || value > ORDER_SIZE.max) {
    throw new ApiError(`Order size must be a finite number between ${ORDER_SIZE.min} and ${ORDER_SIZE.max}% of balance`, 400)
  }
}

export function validateBotData(data: Record<string, unknown>, { partial = false } = {}) {
  validateBotOrderSize(data);

  validateFields(
    data,
    partial ? [] : ['name', 'exchange', 'pair'],
    {
      name: (value) =>
        (typeof value === 'string' && value.trim().length > 0 && value.length <= BOT_NAME_MAX_LENGTH) ||
        `Bot name must contain 1 to ${BOT_NAME_MAX_LENGTH} characters`,
      pair: (value) => (typeof value === 'string' && value.trim().length > 0) || 'Trading pair is required',
      stoploss_percentage: (value) =>
        value === null ||
        (typeof value === 'number' && Number.isFinite(value) && value >= STOP_LOSS.min && value <= STOP_LOSS.max) ||
        `Stop-loss must be a number between ${STOP_LOSS.min} and ${STOP_LOSS.max}%`,
      exchange: (value) => {
        if (typeof value !== 'string') return 'Invalid exchange selection'
        const normalized = value.toLowerCase() as SupportedExchange
        return (
          enabledExchangeSet.has(normalized) ||
          `Invalid exchange. Must be one of ${Array.from(enabledExchangeSet).join(', ')}`
        )
      }
    }
  );
}

/**
 * Standard success response
 */
export function successResponse(data: unknown = null, status: number = 200) {
  if (status === 204) return new NextResponse(null, { status })
  return NextResponse.json({
    success: true,
    data
  }, { status });
}

/**
 * Standard error response handler
 */
export function handleApiError(error: unknown) {
  const err = normalizeError(error)
  logger.error('API operation error', err, {
    statusCode: error instanceof ApiError ? error.statusCode : 500
  });
  
  const status = error instanceof ApiError ? error.statusCode : 500;
  const message = error instanceof Error ? error.message : 'An unexpected error occurred';
  
  return NextResponse.json({
    success: false,
    error: message,
    data: error instanceof ApiError ? error.data : undefined
  }, { status });
} 
