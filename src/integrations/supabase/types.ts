export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.18"
  }
  public: {
    Tables: {
      creator_subscription_plans: {
        Row: {
          amount_atomic: number
          asset_id: string
          created_at: string
          creator_id: string
          id: string
          platform_fee_bps: number
        }
        Insert: {
          amount_atomic: number
          asset_id?: string
          created_at?: string
          creator_id: string
          id: string
          platform_fee_bps?: number
        }
        Update: {
          amount_atomic?: number
          asset_id?: string
          created_at?: string
          creator_id?: string
          id?: string
          platform_fee_bps?: number
        }
        Relationships: [
          {
            foreignKeyName: "creator_subscription_plans_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      profile_featured_theses: {
        Row: {
          created_at: string
          thesis_id: string
          user_id: string
        }
        Insert: {
          created_at?: string
          thesis_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          thesis_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "profile_featured_theses_thesis_id_fkey"
            columns: ["thesis_id"]
            isOneToOne: false
            referencedRelation: "theses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "profile_featured_theses_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      profile_follows: {
        Row: {
          created_at: string
          follower_id: string
          following_id: string
        }
        Insert: {
          created_at?: string
          follower_id: string
          following_id: string
        }
        Update: {
          created_at?: string
          follower_id?: string
          following_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "profile_follows_follower_id_fkey"
            columns: ["follower_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "profile_follows_following_id_fkey"
            columns: ["following_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          avatar_url: string | null
          bio: string | null
          created_at: string
          display_name: string
          id: string
          onboarding_completed: boolean
          research_label: string | null
          updated_at: string
          username: string
        }
        Insert: {
          avatar_url?: string | null
          bio?: string | null
          created_at?: string
          display_name: string
          id: string
          onboarding_completed?: boolean
          research_label?: string | null
          updated_at?: string
          username: string
        }
        Update: {
          avatar_url?: string | null
          bio?: string | null
          created_at?: string
          display_name?: string
          id?: string
          onboarding_completed?: boolean
          research_label?: string | null
          updated_at?: string
          username?: string
        }
        Relationships: []
      }
      research_access_types: {
        Row: {
          access_type: string
          created_at: string
          version_id: string
        }
        Insert: {
          access_type: string
          created_at?: string
          version_id: string
        }
        Update: {
          access_type?: string
          created_at?: string
          version_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "research_access_types_version_id_fkey"
            columns: ["version_id"]
            isOneToOne: true
            referencedRelation: "research_versions"
            referencedColumns: ["id"]
          },
        ]
      }
      research_collection_items: {
        Row: {
          collection_id: string
          created_at: string
          thesis_id: string
        }
        Insert: {
          collection_id: string
          created_at?: string
          thesis_id: string
        }
        Update: {
          collection_id?: string
          created_at?: string
          thesis_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "research_collection_items_collection_id_fkey"
            columns: ["collection_id"]
            isOneToOne: false
            referencedRelation: "research_collections"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "research_collection_items_thesis_id_fkey"
            columns: ["thesis_id"]
            isOneToOne: false
            referencedRelation: "theses"
            referencedColumns: ["id"]
          },
        ]
      }
      research_collections: {
        Row: {
          created_at: string
          description: string
          id: string
          is_public: boolean
          title: string
          updated_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          description?: string
          id?: string
          is_public?: boolean
          title: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          description?: string
          id?: string
          is_public?: boolean
          title?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "research_collections_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      research_entitlements: {
        Row: {
          backend_reference: string | null
          buyer_id: string
          created_at: string
          id: string
          source: string
          source_entitlement_id: string | null
          version_id: string
        }
        Insert: {
          backend_reference?: string | null
          buyer_id: string
          created_at?: string
          id?: string
          source: string
          source_entitlement_id?: string | null
          version_id: string
        }
        Update: {
          backend_reference?: string | null
          buyer_id?: string
          created_at?: string
          id?: string
          source?: string
          source_entitlement_id?: string | null
          version_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "research_entitlements_buyer_id_fkey"
            columns: ["buyer_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "research_entitlements_source_entitlement_id_fkey"
            columns: ["source_entitlement_id"]
            isOneToOne: false
            referencedRelation: "research_entitlements"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "research_entitlements_version_id_fkey"
            columns: ["version_id"]
            isOneToOne: false
            referencedRelation: "research_versions"
            referencedColumns: ["id"]
          },
        ]
      }
      research_offers: {
        Row: {
          amount_atomic: number
          asset_id: string
          created_at: string
          creator_id: string
          description: string
          id: string
          platform_fee_bps: number
          version_id: string
        }
        Insert: {
          amount_atomic: number
          asset_id: string
          created_at?: string
          creator_id: string
          description: string
          id: string
          platform_fee_bps?: number
          version_id: string
        }
        Update: {
          amount_atomic?: number
          asset_id?: string
          created_at?: string
          creator_id?: string
          description?: string
          id?: string
          platform_fee_bps?: number
          version_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "research_offers_version_id_creator_id_fkey"
            columns: ["version_id", "creator_id"]
            isOneToOne: false
            referencedRelation: "research_versions"
            referencedColumns: ["id", "creator_id"]
          },
        ]
      }
      research_payments: {
        Row: {
          created_at: string
          creator_address: string
          creator_atomic: number
          creator_id: string
          expires_at: string
          finalized_slot: number | null
          gross_atomic: number
          id: string
          kind: string
          message_digest: string
          mint: string
          network: string
          payer_address: string
          payer_id: string
          plan_id: string | null
          platform_atomic: number
          quote: Json
          session_id: string
          signature: string | null
          status: string
          subscription_id: string | null
          treasury_address: string
          verified_at: string | null
          version_id: string | null
        }
        Insert: {
          created_at?: string
          creator_address: string
          creator_atomic: number
          creator_id: string
          expires_at: string
          finalized_slot?: number | null
          gross_atomic: number
          id: string
          kind: string
          message_digest: string
          mint?: string
          network?: string
          payer_address: string
          payer_id: string
          plan_id?: string | null
          platform_atomic: number
          quote: Json
          session_id: string
          signature?: string | null
          status?: string
          subscription_id?: string | null
          treasury_address: string
          verified_at?: string | null
          version_id?: string | null
        }
        Update: {
          created_at?: string
          creator_address?: string
          creator_atomic?: number
          creator_id?: string
          expires_at?: string
          finalized_slot?: number | null
          gross_atomic?: number
          id?: string
          kind?: string
          message_digest?: string
          mint?: string
          network?: string
          payer_address?: string
          payer_id?: string
          plan_id?: string | null
          platform_atomic?: number
          quote?: Json
          session_id?: string
          signature?: string | null
          status?: string
          subscription_id?: string | null
          treasury_address?: string
          verified_at?: string | null
          version_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "research_payments_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "research_payments_payer_id_fkey"
            columns: ["payer_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "research_payments_plan_id_fkey"
            columns: ["plan_id"]
            isOneToOne: false
            referencedRelation: "creator_subscription_plans"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "research_payments_version_id_fkey"
            columns: ["version_id"]
            isOneToOne: false
            referencedRelation: "research_versions"
            referencedColumns: ["id"]
          },
        ]
      }
      research_versions: {
        Row: {
          change_summary: string
          created_at: string
          creator_id: string
          edition: number
          id: string
          thesis_id: string
        }
        Insert: {
          change_summary: string
          created_at?: string
          creator_id: string
          edition: number
          id: string
          thesis_id: string
        }
        Update: {
          change_summary?: string
          created_at?: string
          creator_id?: string
          edition?: number
          id?: string
          thesis_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "research_versions_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "research_versions_thesis_id_fkey"
            columns: ["thesis_id"]
            isOneToOne: false
            referencedRelation: "theses"
            referencedColumns: ["id"]
          },
        ]
      }
      saved_theses: {
        Row: {
          created_at: string
          id: string
          thesis_id: string
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          thesis_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          thesis_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "thesis_arch_saved_thesis_fk"
            columns: ["thesis_id"]
            isOneToOne: false
            referencedRelation: "theses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "thesis_arch_saved_user_fk"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      theses: {
        Row: {
          access_type: string
          asset: string
          asset_name: string
          author_handle: string
          author_id: string | null
          author_name: string
          conviction: number
          created_at: string
          direction: string
          evidence: string[]
          evidence_url: string | null
          expires_at: string | null
          headline: string
          horizon: string
          id: string
          image_paths: string[]
          invalidation: string
          is_demo: boolean
          market_baseline: Json | null
          market_identity: Json | null
          market_token_id: string | null
          position: string
          prediction_outcome: string | null
          protected_version_id: string | null
          reasoning: string
          resolution: string | null
          resolution_accuracy_eligible: boolean | null
          resolution_method: string | null
          resolution_source: string | null
          resolution_verified_at: string | null
          resolved_at: string | null
          settlement_rule: string | null
          slug: string
          status: string
          target: string | null
          target_price: number | null
          ticker: string
          time_horizon: string
          unlock_price_atomic: number | null
          user_id: string | null
        }
        Insert: {
          access_type?: string
          asset: string
          asset_name: string
          author_handle?: string
          author_id?: string | null
          author_name?: string
          conviction: number
          created_at?: string
          direction: string
          evidence?: string[]
          evidence_url?: string | null
          expires_at?: string | null
          headline: string
          horizon: string
          id?: string
          image_paths?: string[]
          invalidation: string
          is_demo?: boolean
          market_baseline?: Json | null
          market_identity?: Json | null
          market_token_id?: string | null
          position: string
          prediction_outcome?: string | null
          protected_version_id?: string | null
          reasoning: string
          resolution?: string | null
          resolution_accuracy_eligible?: boolean | null
          resolution_method?: string | null
          resolution_source?: string | null
          resolution_verified_at?: string | null
          resolved_at?: string | null
          settlement_rule?: string | null
          slug?: string
          status?: string
          target?: string | null
          target_price?: number | null
          ticker: string
          time_horizon: string
          unlock_price_atomic?: number | null
          user_id?: string | null
        }
        Update: {
          access_type?: string
          asset?: string
          asset_name?: string
          author_handle?: string
          author_id?: string | null
          author_name?: string
          conviction?: number
          created_at?: string
          direction?: string
          evidence?: string[]
          evidence_url?: string | null
          expires_at?: string | null
          headline?: string
          horizon?: string
          id?: string
          image_paths?: string[]
          invalidation?: string
          is_demo?: boolean
          market_baseline?: Json | null
          market_identity?: Json | null
          market_token_id?: string | null
          position?: string
          prediction_outcome?: string | null
          protected_version_id?: string | null
          reasoning?: string
          resolution?: string | null
          resolution_accuracy_eligible?: boolean | null
          resolution_method?: string | null
          resolution_source?: string | null
          resolution_verified_at?: string | null
          resolved_at?: string | null
          settlement_rule?: string | null
          slug?: string
          status?: string
          target?: string | null
          target_price?: number | null
          ticker?: string
          time_horizon?: string
          unlock_price_atomic?: number | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "theses_protected_version_id_fkey"
            columns: ["protected_version_id"]
            isOneToOne: false
            referencedRelation: "research_versions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "thesis_arch_author_fk"
            columns: ["author_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "thesis_arch_user_fk"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      thesis_comments: {
        Row: {
          author_handle: string
          author_id: string
          author_name: string
          body: string
          created_at: string
          id: string
          thesis_id: string
        }
        Insert: {
          author_handle?: string
          author_id: string
          author_name?: string
          body: string
          created_at?: string
          id?: string
          thesis_id: string
        }
        Update: {
          author_handle?: string
          author_id?: string
          author_name?: string
          body?: string
          created_at?: string
          id?: string
          thesis_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "thesis_arch_comment_author_fk"
            columns: ["author_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "thesis_comments_thesis_id_fkey"
            columns: ["thesis_id"]
            isOneToOne: false
            referencedRelation: "theses"
            referencedColumns: ["id"]
          },
        ]
      }
      thesis_drafts: {
        Row: {
          body: Json
          created_at: string
          id: string
          updated_at: string
          user_id: string
        }
        Insert: {
          body?: Json
          created_at?: string
          id?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          body?: Json
          created_at?: string
          id?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "thesis_drafts_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      thesis_resolution_requests: {
        Row: {
          accuracy_eligible: boolean | null
          author_id: string
          claimed_outcome: string
          created_at: string
          evidence_url: string
          explanation: string
          id: string
          price_check: Json | null
          review_notes: string | null
          reviewed_at: string | null
          reviewed_by: string | null
          status: string
          thesis_id: string
          verification_source: string | null
          verified_outcome: string | null
        }
        Insert: {
          accuracy_eligible?: boolean | null
          author_id: string
          claimed_outcome: string
          created_at?: string
          evidence_url: string
          explanation: string
          id?: string
          price_check?: Json | null
          review_notes?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
          thesis_id: string
          verification_source?: string | null
          verified_outcome?: string | null
        }
        Update: {
          accuracy_eligible?: boolean | null
          author_id?: string
          claimed_outcome?: string
          created_at?: string
          evidence_url?: string
          explanation?: string
          id?: string
          price_check?: Json | null
          review_notes?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
          thesis_id?: string
          verification_source?: string | null
          verified_outcome?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "resolution_requests_author_fk"
            columns: ["author_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "resolution_requests_reviewer_fk"
            columns: ["reviewed_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "resolution_requests_thesis_fk"
            columns: ["thesis_id"]
            isOneToOne: false
            referencedRelation: "theses"
            referencedColumns: ["id"]
          },
        ]
      }
      thesis_settlement_evidence: {
        Row: {
          candles: Json
          created_at: string
          id: string
          outcome: string | null
          range_end: string
          range_start: string
          source: string
          thesis_id: string
        }
        Insert: {
          candles: Json
          created_at?: string
          id?: string
          outcome?: string | null
          range_end: string
          range_start: string
          source: string
          thesis_id: string
        }
        Update: {
          candles?: Json
          created_at?: string
          id?: string
          outcome?: string | null
          range_end?: string
          range_start?: string
          source?: string
          thesis_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "thesis_settlement_evidence_thesis_id_fkey"
            columns: ["thesis_id"]
            isOneToOne: false
            referencedRelation: "theses"
            referencedColumns: ["id"]
          },
        ]
      }
      thesis_tips: {
        Row: {
          created_at: string
          creator_address: string
          creator_atomic: number
          creator_handle: string
          creator_id: string
          expires_at: string
          finalized_slot: number | null
          gross_atomic: number
          id: string
          message_digest: string
          mint: string
          network: string
          payer_address: string
          payer_id: string
          platform_atomic: number
          quote: Json
          session_id: string
          signature: string | null
          status: string
          thesis_id: string | null
          treasury_address: string
          verified_at: string | null
        }
        Insert: {
          created_at?: string
          creator_address: string
          creator_atomic: number
          creator_handle: string
          creator_id: string
          expires_at: string
          finalized_slot?: number | null
          gross_atomic: number
          id: string
          message_digest: string
          mint?: string
          network?: string
          payer_address: string
          payer_id: string
          platform_atomic: number
          quote: Json
          session_id: string
          signature?: string | null
          status?: string
          thesis_id?: string | null
          treasury_address: string
          verified_at?: string | null
        }
        Update: {
          created_at?: string
          creator_address?: string
          creator_atomic?: number
          creator_handle?: string
          creator_id?: string
          expires_at?: string
          finalized_slot?: number | null
          gross_atomic?: number
          id?: string
          message_digest?: string
          mint?: string
          network?: string
          payer_address?: string
          payer_id?: string
          platform_atomic?: number
          quote?: Json
          session_id?: string
          signature?: string | null
          status?: string
          thesis_id?: string | null
          treasury_address?: string
          verified_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "thesis_tips_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "thesis_tips_payer_id_fkey"
            columns: ["payer_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "thesis_tips_thesis_id_fkey"
            columns: ["thesis_id"]
            isOneToOne: false
            referencedRelation: "theses"
            referencedColumns: ["id"]
          },
        ]
      }
      thesis_updates: {
        Row: {
          author_id: string
          body: string
          content: string
          created_at: string
          id: string
          thesis_id: string
          user_id: string
        }
        Insert: {
          author_id: string
          body: string
          content: string
          created_at?: string
          id?: string
          thesis_id: string
          user_id: string
        }
        Update: {
          author_id?: string
          body?: string
          content?: string
          created_at?: string
          id?: string
          thesis_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "thesis_arch_update_author_fk"
            columns: ["author_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "thesis_arch_update_user_fk"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "thesis_updates_thesis_id_fkey"
            columns: ["thesis_id"]
            isOneToOne: false
            referencedRelation: "theses"
            referencedColumns: ["id"]
          },
        ]
      }
      thesis_views: {
        Row: {
          created_at: string
          id: string
          thesis_id: string
          viewer_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          thesis_id: string
          viewer_id: string
        }
        Update: {
          created_at?: string
          id?: string
          thesis_id?: string
          viewer_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "thesis_views_thesis_id_fkey"
            columns: ["thesis_id"]
            isOneToOne: false
            referencedRelation: "theses"
            referencedColumns: ["id"]
          },
        ]
      }
      thesis_votes: {
        Row: {
          created_at: string
          side: string
          thesis_id: string
          user_id: string
        }
        Insert: {
          created_at?: string
          side: string
          thesis_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          side?: string
          thesis_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "thesis_votes_thesis_id_fkey"
            columns: ["thesis_id"]
            isOneToOne: false
            referencedRelation: "theses"
            referencedColumns: ["id"]
          },
        ]
      }
      token_watchlist: {
        Row: {
          created_at: string
          token_id: string
          user_id: string
        }
        Insert: {
          created_at?: string
          token_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          token_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "token_watchlist_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      user_embedded_wallets: {
        Row: {
          address: string
          chain_type: string
          created_at: string
          id: string
          privy_user_id: string
          status: string
          supported_networks: string[]
          updated_at: string
          user_id: string
          wallet_id: string | null
        }
        Insert: {
          address: string
          chain_type: string
          created_at?: string
          id?: string
          privy_user_id: string
          status?: string
          supported_networks: string[]
          updated_at?: string
          user_id: string
          wallet_id?: string | null
        }
        Update: {
          address?: string
          chain_type?: string
          created_at?: string
          id?: string
          privy_user_id?: string
          status?: string
          supported_networks?: string[]
          updated_at?: string
          user_id?: string
          wallet_id?: string | null
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      begin_checkout_check: {
        Args: { _intent_id: string; _session_id: string; _user_id: string }
        Returns: undefined
      }
      begin_wallet_challenge: {
        Args: {
          _chain: string
          _id: string
          _nonce: string
          _origin: string
          _session_id: string
          _user_id: string
          _wallet: string
        }
        Returns: unknown[]
        SetofOptions: {
          from: "*"
          to: "wallet_challenges"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      cancel_creator_subscription: { Args: { _id: string }; Returns: boolean }
      checkout_context: {
        Args: { _intent_id: string; _session_id: string; _user_id: string }
        Returns: Json
      }
      checkout_pending: {
        Args: { _session_id: string; _user_id: string }
        Returns: Json
      }
      checkout_wallet: {
        Args: { _chain: string; _session_id: string; _user_id: string }
        Returns: Json
      }
      confirm_wallet_challenge: {
        Args: {
          _id: string
          _session_id: string
          _signature_digest: string
          _user_id: string
        }
        Returns: string
      }
      create_classified_research_version: {
        Args: {
          _access_type: string
          _content: string
          _id: string
          _images: string[]
          _summary: string
          _thesis_id: string
        }
        Returns: string
      }
      create_purchase_intent: {
        Args: {
          _deployment_id: string
          _id: string
          _offer_id: string
          _session_id: string
          _user_id: string
        }
        Returns: unknown[]
        SetofOptions: {
          from: "*"
          to: "purchase_intents"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      create_research_listing: {
        Args: {
          _amount_atomic: string
          _content: string
          _description: string
          _offer_id: string
          _summary: string
          _thesis_id: string
          _version_id: string
        }
        Returns: string
      }
      create_research_offer: {
        Args: {
          _amount_atomic: string
          _asset_id: string
          _description: string
          _id: string
          _version_id: string
        }
        Returns: string
      }
      create_research_version: {
        Args: {
          _content: string
          _id: string
          _images?: string[]
          _summary: string
          _thesis_id: string
        }
        Returns: string
      }
      grant_research_update: {
        Args: { _from_version_id: string; _version_id: string }
        Returns: number
      }
      inner_thesians_count: { Args: { _creator_id: string }; Returns: number }
      inner_thesians_list: {
        Args: { _creator_id: string; _offset?: number }
        Returns: {
          avatar_url: string
          display_name: string
          id: string
          username: string
        }[]
      }
      my_creator_membership: { Args: { _creator: string }; Returns: Json }
      my_research_purchases: {
        Args: never
        Returns: {
          asset_id: string
          created_at: string
          gross_atomic: string
          receipt_id: string
          transaction_id: string
          version_id: string
        }[]
      }
      my_tip_dashboard: {
        Args: { _direction?: string; _page?: number }
        Returns: Json
      }
      prepare_direct_research_payment: {
        Args: {
          _buyer: string
          _digest: string
          _id: string
          _kind: string
          _quote: Json
          _session: string
          _target: string
        }
        Returns: Json
      }
      publish_protected_thesis: {
        Args: { _baseline?: Json; _data: Json; _id: string }
        Returns: {
          created_at: string
          id: string
          slug: string
        }[]
      }
      read_embedded_wallet_metadata: {
        Args: never
        Returns: {
          address: string
          chain_type: string
          created_at: string
          id: string
          privy_user_id: string
          status: string
          supported_networks: string[]
          updated_at: string
          user_id: string
          wallet_id: string | null
        }[]
        SetofOptions: {
          from: "*"
          to: "user_embedded_wallets"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      read_protected_thesis: { Args: { _id: string }; Returns: Json }
      read_research_version: {
        Args: { _version_id: string }
        Returns: {
          content: string
          image_paths: string[]
        }[]
      }
      read_wallet_challenge: {
        Args: { _id: string; _session_id: string; _user_id: string }
        Returns: unknown[]
        SetofOptions: {
          from: "*"
          to: "wallet_challenges"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      record_embedded_wallet_metadata: {
        Args: {
          _address: string
          _chain_type: string
          _privy_user_id: string
          _session_id: string
          _user_id: string
          _wallet_id: string
        }
        Returns: {
          address: string
          chain_type: string
          created_at: string
          id: string
          privy_user_id: string
          status: string
          supported_networks: string[]
          updated_at: string
          user_id: string
          wallet_id: string | null
        }[]
        SetofOptions: {
          from: "*"
          to: "user_embedded_wallets"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      record_thesis_view: {
        Args: { _thesis_id: string; _viewer_id?: string }
        Returns: number
      }
      research_activity: {
        Args: { _include_private?: boolean; _page?: number; _user_id: string }
        Returns: {
          event_id: string
          headline: string
          kind: string
          occurred_at: string
          slug: string
          thesis_id: string
        }[]
      }
      research_payment_assets: {
        Args: never
        Returns: {
          decimals: number
          id: string
          network: string
          symbol: string
          token_address: string
        }[]
      }
      research_portfolio_metrics: {
        Args: { _user_id: string }
        Returns: {
          agrees: number
          views: number
        }[]
      }
      save_checkout_authorization: {
        Args: {
          _blockhash: string
          _digest: string
          _height: number
          _intent_id: string
          _session_id: string
          _transaction: string
          _user_id: string
        }
        Returns: Json
      }
      save_checkout_order: {
        Args: {
          _digest: string
          _expected: Json
          _intent_id: string
          _session_id: string
          _user_id: string
        }
        Returns: Json
      }
      save_checkout_submission: {
        Args: {
          _blockhash: string
          _intent_id: string
          _session_id: string
          _signature: string
          _transaction: string
          _user_id: string
        }
        Returns: undefined
      }
      set_creator_subscription_price: {
        Args: { _amount_atomic: string; _id: string }
        Returns: string
      }
      settle_checkout: {
        Args: {
          _evidence: string
          _intent_id: string
          _session_id: string
          _user_id: string
        }
        Returns: string
      }
      settle_direct_research_payment: {
        Args: {
          _buyer: string
          _digest: string
          _id: string
          _session: string
          _signature: string
          _slot: number
          _status: string
        }
        Returns: Json
      }
      settle_research_escrow_receipt: {
        Args: {
          _block_reference: string
          _buyer_id: string
          _deployment_id: string
          _escrow_reference: string
          _event_index: number
          _gross_atomic: string
          _offer_id: string
          _order_digest: string
          _payer_wallet: string
          _proof_digest: string
          _transaction_id: string
        }
        Returns: string
      }
      thesis_can_review: { Args: never; Returns: boolean }
      thesis_claim_settlements: { Args: never; Returns: Json }
      thesis_follow_counts: {
        Args: { _user_id: string }
        Returns: {
          followers: number
          following: number
        }[]
      }
      thesis_profile_stats: {
        Args: { _user_id: string }
        Returns: {
          correct: number
          eligible: number
          expired: number
          open: number
          published: number
          resolved: number
        }[]
      }
      thesis_record_settlement: {
        Args: { _candles?: Json; _lease: string; _thesis_id: string }
        Returns: Json
      }
      thesis_review_resolution: {
        Args: {
          _decision: string
          _eligible: boolean
          _notes: string
          _outcome: string
          _price_check?: Json
          _request_id: string
          _source: string
        }
        Returns: string
      }
      thesis_settlement_status: { Args: { _thesis_id: string }; Returns: Json }
      thesis_view_totals: {
        Args: { _thesis_ids: string[] }
        Returns: {
          thesis_id: string
          views: number
        }[]
      }
      thesis_vote_counts: {
        Args: { _thesis_id: string }
        Returns: {
          agree: number
          disagree: number
        }[]
      }
      thesis_vote_totals: {
        Args: { _thesis_ids: string[] }
        Returns: {
          agree: number
          disagree: number
          thesis_id: string
        }[]
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
