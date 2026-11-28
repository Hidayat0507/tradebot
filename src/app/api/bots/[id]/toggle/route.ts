import { NextRequest, NextResponse } from 'next/server'
import { ApiError, getBotWithOwnership, handleApiError } from '@/app/api/_middleware/api-handler'

export async function POST(
  request: NextRequest,
  props: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await props.params
    const { bot, user, supabase } = await getBotWithOwnership<{ enabled: boolean }>(request, id, 'enabled')
    const { data, error } = await supabase
      .from('bots')
      .update({ enabled: !bot.enabled })
      .eq('id', id)
      .eq('user_id', user.id)
      .eq('enabled', bot.enabled)
      .select('id')
      .maybeSingle()

    if (error) throw new ApiError('Failed to toggle bot', 500)
    if (!data) throw new ApiError('Bot status changed; refresh and try again', 409)
    return NextResponse.json({ success: true })
  } catch (error) {
    return handleApiError(error)
  }
}
