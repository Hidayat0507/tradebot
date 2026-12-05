// @ts-nocheck
import { getSupabase } from './client';
import type { Trade } from '@/types';

export class DatabaseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DatabaseError';
  }
}

export async function getTrades(userId: string): Promise<Trade[]> {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
    throw new DatabaseError('Database configuration missing');
  }

  const { data, error } = await getSupabase()
    .from('trades')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false });

  if (error) throw new DatabaseError(`Failed to get trades: ${error.message}`);
  return data || [];
}

export async function toggleBot(botId: string, enabled: boolean): Promise<void> {
  const { error } = await getSupabase()
    .from('bots')
    .update({ enabled })
    .eq('id', botId)

  if (error) throw new DatabaseError(`Failed to toggle bot: ${error.message}`)
}
