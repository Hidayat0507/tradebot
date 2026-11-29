// Base types that represent our database enums
export type SupportedExchange = 'hyperliquid' | 'bitget'
export type TradeSide = 'buy' | 'sell'
export type TradeStatus = 'OPEN' | 'CLOSED' | 'CANCELLED'

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export interface Database {
  public: {
    Tables: {
      // Maintained from the checked-in migrations; no hosted schema access required.
      bot_strategies: {
        Row: {
          id: string
          bot_id: string
          user_id: string
          name: string
          pine_source: string
          definition: Json
          converter: string
          timeframe: string
          mode: string
          paper_quote_size: number
          enabled: boolean
          allow_testnet: boolean
          max_orders_per_day: number
          kill_switch_tripped_at: string | null
          last_candle_time: string | null
          last_signal_at: string | null
          last_signal: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          bot_id: string
          user_id: string
          name?: string
          pine_source: string
          definition: Json
          converter?: string
          timeframe?: string
          mode?: string
          paper_quote_size?: number
          enabled?: boolean
          allow_testnet?: boolean
          max_orders_per_day?: number
          kill_switch_tripped_at?: string | null
          last_candle_time?: string | null
          last_signal_at?: string | null
          last_signal?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          bot_id?: string
          user_id?: string
          name?: string
          pine_source?: string
          definition?: Json
          converter?: string
          timeframe?: string
          mode?: string
          paper_quote_size?: number
          enabled?: boolean
          allow_testnet?: boolean
          max_orders_per_day?: number
          kill_switch_tripped_at?: string | null
          last_candle_time?: string | null
          last_signal_at?: string | null
          last_signal?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: [{
          foreignKeyName: 'bot_strategies_bot_id_fkey'
          columns: ['bot_id']
          isOneToOne: true
          referencedRelation: 'bots'
          referencedColumns: ['id']
        }]
      }
      signals: {
        Row: { id: number; bot_id: string; alert_id: string; ts: string; created_at: string }
        Insert: { id?: never; bot_id: string; alert_id: string; ts: string; created_at?: string }
        Update: { id?: never; bot_id?: string; alert_id?: string; ts?: string; created_at?: string }
        Relationships: [{
          foreignKeyName: 'signals_bot_id_fkey'
          columns: ['bot_id']
          isOneToOne: false
          referencedRelation: 'bots'
          referencedColumns: ['id']
        }]
      }
      bots: {
        Row: {
          mode: 'live' | 'paper' | 'testnet'
          id: string
          user_id: string
          name: string
          exchange: string
          pair: string
          max_position_size: number
          stoploss_percentage?: number
          enabled: boolean
          api_key: string
          api_secret: string
           password?: string
          webhook_secret: string
          created_at: string
          updated_at: string
        }
        Insert: {
          mode?: 'live' | 'paper' | 'testnet'
          id?: string
          user_id: string
          name: string
          exchange: string
          pair: string
          max_position_size: number
          stoploss_percentage?: number
          enabled: boolean
          api_key: string
          api_secret: string
           password?: string
          webhook_secret: string
          created_at?: string
          updated_at?: string
        }
        Update: {
          mode?: 'live' | 'paper' | 'testnet'
          id?: string
          user_id?: string
          name?: string
          exchange?: string
          pair?: string
          max_position_size?: number
          stoploss_percentage?: number
          enabled?: boolean
          api_key?: string
          api_secret?: string
           password?: string
          webhook_secret?: string
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      trades: {
        Row: {
          id: string
          user_id: string
          external_id: string
          bot_id: string
          symbol: string
          side: string
          status: string
          size: number
          price: number | null
          pnl: number | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          user_id: string
          external_id: string
          bot_id: string
          symbol: string
          side: string
          status: string
          size: number
          price?: number | null
          pnl?: number | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          user_id?: string
          external_id?: string
          bot_id?: string
          symbol?: string
          side?: string
          status?: string
          size?: number
          price?: number | null
          pnl?: number | null
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      logs: {
        Row: {
          id: string
          user_id: string
          bot_id: string
          timestamp: string
          type: 'info' | 'warning' | 'error' | 'success'
          message: string
          details: Json | null
          created_at: string
        }
        Insert: {
          id?: string
          user_id: string
          bot_id: string
          timestamp?: string
          type: 'info' | 'warning' | 'error' | 'success'
          message: string
          details?: Json | null
          created_at?: string
        }
        Update: {
          id?: string
          user_id?: string
          bot_id?: string
          timestamp?: string
          type?: 'info' | 'warning' | 'error' | 'success'
          message?: string
          details?: Json | null
          created_at?: string
        }
        Relationships: []
      }
      exchange_config: {
        Row: {
          id: string
          user_id: string
          exchange: string
          api_key: string
          api_secret: string
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          user_id: string
          exchange: string
          api_key: string
          api_secret: string
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          user_id?: string
          exchange?: string
          api_key?: string
          api_secret?: string
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      user_subscriptions: {
        Row: {
          user_id: string
          stripe_customer_id: string | null
          stripe_subscription_id: string | null
          plan: string
          status: string
          max_bots: number | null
          current_period_end: string | null
          cancel_at_period_end: boolean
          metadata: Json | null
          created_at: string
          updated_at: string
        }
        Insert: {
          user_id: string
          stripe_customer_id?: string | null
          stripe_subscription_id?: string | null
          plan?: string
          status?: string
          max_bots?: number | null
          current_period_end?: string | null
          cancel_at_period_end?: boolean
          metadata?: Json | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          user_id?: string
          stripe_customer_id?: string | null
          stripe_subscription_id?: string | null
          plan?: string
          status?: string
          max_bots?: number | null
          current_period_end?: string | null
          cancel_at_period_end?: boolean
          metadata?: Json | null
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      paper_inventory: {
        Args: { p_bot_id: string; p_user_id: string; p_symbols: string[]; p_size: number; p_price: number }
        Returns: { open_size: number; pnl: number; last_price: number | null }[]
      }
      record_paper_fill: {
        Args: {
          p_bot_id: string; p_user_id: string; p_external_id: string; p_symbol: string;
          p_side: string; p_size: number; p_price: number; p_symbols: string[]
        }
        Returns: Database['public']['Tables']['trades']['Row'][]
      }
      claim_strategy_order: {
        Args: { p_bot_id: string; p_alert_id: string; p_ts: string }
        Returns: string
      }
      clear_strategy_kill_switch: {
        Args: { p_bot_id: string; p_user_id: string }
        Returns: boolean
      }
    }
    Enums: {
      trade_side: TradeSide
      trade_status: TradeStatus
      supported_exchange: SupportedExchange
    }
  }
}
