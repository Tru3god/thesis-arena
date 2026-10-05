type WalletChallengeRow = {
  id: string;
  user_id: string;
  session_id: string;
  network: string;
  chain_reference: string;
  origin: string;
  wallet: string;
  nonce: string;
  message: string;
  created_at: string;
  expires_at: string;
};
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.18";
  };
  public: {
    Tables: {
      research_versions: {
        Row: {
          id: string;
          thesis_id: string;
          creator_id: string;
          edition: number;
          change_summary: string;
          created_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      research_offers: {
        // Atomic units are bounded by the database to safe JS integers.
        Row: {
          id: string;
          version_id: string;
          creator_id: string;
          description: string;
          asset_id: string;
          amount_atomic: number;
          platform_fee_bps: number;
          created_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      research_entitlements: {
        Row: {
          id: string;
          buyer_id: string;
          version_id: string;
          source: "backend" | "creator_update";
          source_entitlement_id: string | null;
          backend_reference: string | null;
          created_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      profile_featured_theses: {
        Row: { user_id: string; thesis_id: string; created_at: string };
        Insert: { user_id: string; thesis_id: string; created_at?: string };
        Update: { user_id?: string; thesis_id?: string; created_at?: string };
        Relationships: [];
      };
      thesis_drafts: {
        Row: { id: string; user_id: string; body: Json; created_at: string; updated_at: string };
        Insert: {
          id?: string;
          user_id: string;
          body: Json;
          created_at?: string;
          updated_at?: string;
        };
        Update: { body?: Json; updated_at?: string };
        Relationships: [];
      };
      research_collections: {
        Row: {
          id: string;
          user_id: string;
          title: string;
          description: string;
          is_public: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          title: string;
          description?: string;
          is_public?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: { title?: string; description?: string; is_public?: boolean };
        Relationships: [];
      };
      research_collection_items: {
        Row: { collection_id: string; thesis_id: string; created_at: string };
        Insert: { collection_id: string; thesis_id: string; created_at?: string };
        Update: never;
        Relationships: [];
      };

      profile_follows: {
        Row: {
          created_at: string;
          follower_id: string;
          following_id: string;
        };
        Insert: {
          created_at?: string;
          follower_id: string;
          following_id: string;
        };
        Update: {
          created_at?: string;
          follower_id?: string;
          following_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "profile_follows_follower_id_fkey";
            columns: ["follower_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "profile_follows_following_id_fkey";
            columns: ["following_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      profiles: {
        Row: {
          avatar_url: string | null;
          bio: string | null;
          research_label: string | null;
          created_at: string;
          display_name: string;
          id: string;
          onboarding_completed: boolean;
          updated_at: string;
          username: string;
        };
        Insert: {
          avatar_url?: string | null;
          bio?: string | null;
          research_label?: string | null;
          created_at?: string;
          display_name: string;
          id: string;
          onboarding_completed?: boolean;
          updated_at?: string;
          username: string;
        };
        Update: {
          avatar_url?: string | null;
          bio?: string | null;
          research_label?: string | null;
          created_at?: string;
          display_name?: string;
          id?: string;
          onboarding_completed?: boolean;
          updated_at?: string;
          username?: string;
        };
        Relationships: [];
      };
      saved_theses: {
        Row: {
          created_at: string;
          id: string;
          thesis_id: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          id?: string;
          thesis_id: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          thesis_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "thesis_arch_saved_thesis_fk";
            columns: ["thesis_id"];
            isOneToOne: false;
            referencedRelation: "theses";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "thesis_arch_saved_user_fk";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      theses: {
        Row: {
          image_paths: string[];
          asset: string;
          asset_name: string;
          author_handle: string;
          author_id: string | null;
          author_name: string;
          conviction: number;
          created_at: string;
          direction: string;
          evidence: string[];
          evidence_url: string | null;
          expires_at: string | null;
          headline: string;
          horizon: string;
          id: string;
          invalidation: string;
          is_demo: boolean;
          market_baseline: Json | null;
          market_identity: Json | null;
          market_token_id: string | null;
          position: string;
          prediction_outcome: string | null;
          reasoning: string;
          resolution: string | null;
          resolution_accuracy_eligible: boolean | null;
          resolution_method: string | null;
          resolution_source: string | null;
          resolution_verified_at: string | null;
          resolved_at: string | null;
          settlement_rule: string | null;
          slug: string;
          status: string;
          target: string | null;
          target_price: number | null;
          ticker: string;
          time_horizon: string;
          user_id: string | null;
        };
        Insert: {
          image_paths?: string[];
          asset: string;
          asset_name: string;
          author_handle?: string;
          author_id?: string | null;
          author_name?: string;
          conviction: number;
          created_at?: string;
          direction: string;
          evidence?: string[];
          evidence_url?: string | null;
          expires_at?: string | null;
          headline: string;
          horizon: string;
          id?: string;
          invalidation: string;
          is_demo?: boolean;
          market_baseline?: Json | null;
          market_identity?: Json | null;
          market_token_id?: string | null;
          position: string;
          prediction_outcome?: string | null;
          reasoning: string;
          resolution?: string | null;
          resolution_accuracy_eligible?: boolean | null;
          resolution_method?: string | null;
          resolution_source?: string | null;
          resolution_verified_at?: string | null;
          resolved_at?: string | null;
          settlement_rule?: string | null;
          slug?: string;
          status?: string;
          target?: string | null;
          target_price?: number | null;
          ticker: string;
          time_horizon: string;
          user_id?: string | null;
        };
        Update: {
          image_paths?: string[];
          asset?: string;
          asset_name?: string;
          author_handle?: string;
          author_id?: string | null;
          author_name?: string;
          conviction?: number;
          created_at?: string;
          direction?: string;
          evidence?: string[];
          evidence_url?: string | null;
          expires_at?: string | null;
          headline?: string;
          horizon?: string;
          id?: string;
          invalidation?: string;
          is_demo?: boolean;
          market_baseline?: Json | null;
          market_identity?: Json | null;
          market_token_id?: string | null;
          position?: string;
          prediction_outcome?: string | null;
          reasoning?: string;
          resolution?: string | null;
          resolution_accuracy_eligible?: boolean | null;
          resolution_method?: string | null;
          resolution_source?: string | null;
          resolution_verified_at?: string | null;
          resolved_at?: string | null;
          settlement_rule?: string | null;
          slug?: string;
          status?: string;
          target?: string | null;
          target_price?: number | null;
          ticker?: string;
          time_horizon?: string;
          user_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "thesis_arch_author_fk";
            columns: ["author_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "thesis_arch_user_fk";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      thesis_comments: {
        Row: {
          author_handle: string;
          author_id: string;
          author_name: string;
          body: string;
          created_at: string;
          id: string;
          thesis_id: string;
        };
        Insert: {
          author_handle?: string;
          author_id: string;
          author_name?: string;
          body: string;
          created_at?: string;
          id?: string;
          thesis_id: string;
        };
        Update: {
          author_handle?: string;
          author_id?: string;
          author_name?: string;
          body?: string;
          created_at?: string;
          id?: string;
          thesis_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "thesis_arch_comment_author_fk";
            columns: ["author_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "thesis_comments_thesis_id_fkey";
            columns: ["thesis_id"];
            isOneToOne: false;
            referencedRelation: "theses";
            referencedColumns: ["id"];
          },
        ];
      };
      thesis_resolution_requests: {
        Row: {
          accuracy_eligible: boolean | null;
          author_id: string;
          claimed_outcome: string;
          created_at: string;
          evidence_url: string;
          explanation: string;
          id: string;
          price_check: Json | null;
          review_notes: string | null;
          reviewed_at: string | null;
          reviewed_by: string | null;
          status: string;
          thesis_id: string;
          verification_source: string | null;
          verified_outcome: string | null;
        };
        Insert: {
          accuracy_eligible?: boolean | null;
          author_id: string;
          claimed_outcome: string;
          created_at?: string;
          evidence_url: string;
          explanation: string;
          id?: string;
          price_check?: Json | null;
          review_notes?: string | null;
          reviewed_at?: string | null;
          reviewed_by?: string | null;
          status?: string;
          thesis_id: string;
          verification_source?: string | null;
          verified_outcome?: string | null;
        };
        Update: {
          accuracy_eligible?: boolean | null;
          author_id?: string;
          claimed_outcome?: string;
          created_at?: string;
          evidence_url?: string;
          explanation?: string;
          id?: string;
          price_check?: Json | null;
          review_notes?: string | null;
          reviewed_at?: string | null;
          reviewed_by?: string | null;
          status?: string;
          thesis_id?: string;
          verification_source?: string | null;
          verified_outcome?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "resolution_requests_author_fk";
            columns: ["author_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "resolution_requests_reviewer_fk";
            columns: ["reviewed_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "resolution_requests_thesis_fk";
            columns: ["thesis_id"];
            isOneToOne: false;
            referencedRelation: "theses";
            referencedColumns: ["id"];
          },
        ];
      };
      thesis_settlement_evidence: {
        Row: {
          candles: Json;
          created_at: string;
          id: string;
          outcome: string | null;
          range_end: string;
          range_start: string;
          source: string;
          thesis_id: string;
        };
        Insert: {
          candles: Json;
          created_at?: string;
          id?: string;
          outcome?: string | null;
          range_end: string;
          range_start: string;
          source: string;
          thesis_id: string;
        };
        Update: {
          candles?: Json;
          created_at?: string;
          id?: string;
          outcome?: string | null;
          range_end?: string;
          range_start?: string;
          source?: string;
          thesis_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "thesis_settlement_evidence_thesis_id_fkey";
            columns: ["thesis_id"];
            isOneToOne: false;
            referencedRelation: "theses";
            referencedColumns: ["id"];
          },
        ];
      };
      thesis_updates: {
        Row: {
          author_id: string;
          body: string;
          content: string;
          created_at: string;
          id: string;
          thesis_id: string;
          user_id: string;
        };
        Insert: {
          author_id: string;
          body: string;
          content: string;
          created_at?: string;
          id?: string;
          thesis_id: string;
          user_id: string;
        };
        Update: {
          author_id?: string;
          body?: string;
          content?: string;
          created_at?: string;
          id?: string;
          thesis_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "thesis_arch_update_author_fk";
            columns: ["author_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "thesis_arch_update_user_fk";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "thesis_updates_thesis_id_fkey";
            columns: ["thesis_id"];
            isOneToOne: false;
            referencedRelation: "theses";
            referencedColumns: ["id"];
          },
        ];
      };
      thesis_votes: {
        Row: {
          created_at: string;
          side: string;
          thesis_id: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          side: string;
          thesis_id: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          side?: string;
          thesis_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "thesis_votes_thesis_id_fkey";
            columns: ["thesis_id"];
            isOneToOne: false;
            referencedRelation: "theses";
            referencedColumns: ["id"];
          },
        ];
      };
      token_watchlist: {
        Row: {
          created_at: string;
          token_id: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          token_id: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          token_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "token_watchlist_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      checkout_context: {
        Args: { _intent_id: string; _user_id: string; _session_id: string };
        Returns: Json;
      };
      checkout_wallet: {
        Args: { _user_id: string; _session_id: string; _chain: string };
        Returns: Json;
      };
      checkout_pending: { Args: { _user_id: string; _session_id: string }; Returns: Json };
      save_checkout_order: {
        Args: {
          _intent_id: string;
          _user_id: string;
          _session_id: string;
          _expected: Json;
          _digest: string;
        };
        Returns: Json;
      };
      save_checkout_authorization: {
        Args: {
          _intent_id: string;
          _user_id: string;
          _session_id: string;
          _blockhash: string;
          _height: number;
          _transaction: string;
          _digest: string;
        };
        Returns: Json;
      };
      save_checkout_submission: {
        Args: {
          _intent_id: string;
          _user_id: string;
          _session_id: string;
          _signature: string;
          _blockhash: string;
          _transaction: string;
        };
        Returns: undefined;
      };
      begin_checkout_check: {
        Args: { _intent_id: string; _user_id: string; _session_id: string };
        Returns: undefined;
      };
      settle_checkout: {
        Args: { _intent_id: string; _user_id: string; _session_id: string; _evidence: string };
        Returns: string;
      };
      create_research_listing: {
        Args: {
          _version_id: string;
          _offer_id: string;
          _thesis_id: string;
          _summary: string;
          _content: string;
          _description: string;
          _amount_atomic: string;
        };
        Returns: string;
      };
      begin_wallet_challenge: {
        Args: {
          _id: string;
          _user_id: string;
          _session_id: string;
          _chain: string;
          _origin: string;
          _wallet: string;
          _nonce: string;
        };
        Returns: WalletChallengeRow[];
      };
      read_wallet_challenge: {
        Args: { _id: string; _user_id: string; _session_id: string };
        Returns: WalletChallengeRow[];
      };
      confirm_wallet_challenge: {
        Args: { _id: string; _user_id: string; _session_id: string; _signature_digest: string };
        Returns: string;
      };
      create_purchase_intent: {
        Args: {
          _id: string;
          _user_id: string;
          _session_id: string;
          _offer_id: string;
          _deployment_id: string;
        };
        Returns: {
          id: string;
          buyer_id: string;
          session_id: string;
          offer_id: string;
          version_id: string;
          creator_id: string;
          asset_id: string;
          buyer_binding_id: string;
          creator_binding_id: string;
          deployment_id: string;
          payer_wallet: string;
          creator_wallet: string;
          gross_atomic: number;
          platform_fee_bps: number;
          created_at: string;
          expires_at: string;
        }[];
      };

      settle_research_escrow_receipt: {
        Args: {
          _deployment_id: string;
          _offer_id: string;
          _buyer_id: string;
          _payer_wallet: string;
          _transaction_id: string;
          _event_index: number;
          _gross_atomic: string;
          _escrow_reference: string;
          _block_reference: string;
          _order_digest: string;
          _proof_digest: string;
        };
        Returns: string;
      };
      my_research_purchases: {
        Args: Record<PropertyKey, never>;
        Returns: {
          receipt_id: string;
          version_id: string;
          asset_id: string;
          gross_atomic: string;
          transaction_id: string;
          created_at: string;
        }[];
      };
      create_research_version: {
        Args: {
          _id: string;
          _thesis_id: string;
          _summary: string;
          _content: string;
          _images?: string[];
        };
        Returns: string;
      };
      read_research_version: {
        Args: { _version_id: string };
        Returns: { content: string; image_paths: string[] }[];
      };
      create_research_offer: {
        Args: {
          _id: string;
          _version_id: string;
          _description: string;
          _asset_id: string;
          _amount_atomic: string;
        };
        Returns: string;
      };
      grant_research_update: {
        Args: { _version_id: string; _from_version_id: string };
        Returns: number;
      };
      research_payment_assets: {
        Args: Record<PropertyKey, never>;
        Returns: {
          id: string;
          network: string;
          symbol: string;
          token_address: string;
          decimals: number;
        }[];
      };
      research_portfolio_metrics: {
        Args: { _user_id: string };
        Returns: { views: number; agrees: number }[];
      };
      research_activity: {
        Args: { _user_id: string; _include_private?: boolean; _page?: number };
        Returns: {
          event_id: string;
          kind: string;
          thesis_id: string;
          slug: string;
          headline: string;
          occurred_at: string;
        }[];
      };
      record_thesis_view: { Args: { _thesis_id: string; _viewer_id?: string }; Returns: number };
      thesis_view_totals: {
        Args: { _thesis_ids: string[] };
        Returns: { thesis_id: string; views: number }[];
      };
      thesis_can_review: { Args: never; Returns: boolean };
      thesis_claim_settlements: { Args: never; Returns: Json };
      thesis_follow_counts: {
        Args: { _user_id: string };
        Returns: {
          followers: number;
          following: number;
        }[];
      };
      thesis_profile_stats: {
        Args: { _user_id: string };
        Returns: {
          correct: number;
          eligible: number;
          expired: number;
          open: number;
          published: number;
          resolved: number;
        }[];
      };
      thesis_record_settlement: {
        Args: { _candles?: Json; _lease: string; _thesis_id: string };
        Returns: Json;
      };
      thesis_review_resolution: {
        Args: {
          _decision: string;
          _eligible: boolean;
          _notes: string;
          _outcome: string;
          _price_check?: Json;
          _request_id: string;
          _source: string;
        };
        Returns: string;
      };
      thesis_settlement_status: { Args: { _thesis_id: string }; Returns: Json };
      thesis_vote_counts: {
        Args: { _thesis_id: string };
        Returns: {
          agree: number;
          disagree: number;
        }[];
      };
      thesis_vote_totals: {
        Args: { _thesis_ids: string[] };
        Returns: {
          agree: number;
          disagree: number;
          thesis_id: string;
        }[];
      };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    keyof DefaultSchema["Enums"] | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    keyof DefaultSchema["CompositeTypes"] | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  public: {
    Enums: {},
  },
} as const;
