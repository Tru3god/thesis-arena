export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.18";
  };
  public: {
    Tables: {
      token_watchlist: {
        Row: { user_id: string; token_id: string; created_at: string };
        Insert: { user_id: string; token_id: string; created_at?: string };
        Update: { user_id?: string; token_id?: string; created_at?: string };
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
      thesis_resolution_requests: {
        Row: {
          id: string;
          thesis_id: string;
          author_id: string;
          claimed_outcome: string;
          explanation: string;
          evidence_url: string;
          status: string;
          created_at: string;
          reviewed_by: string | null;
          reviewed_at: string | null;
          review_notes: string | null;
          verified_outcome: string | null;
          verification_source: string | null;
          accuracy_eligible: boolean | null;
          price_check: Json | null;
        };
        Insert: {
          id?: string;
          thesis_id: string;
          author_id: string;
          claimed_outcome: string;
          explanation: string;
          evidence_url: string;
          created_at?: string;
        };
        Update: { status?: string };
        Relationships: [];
      };
      profile_follows: {
        Row: { follower_id: string; following_id: string; created_at: string };
        Insert: { follower_id: string; following_id: string; created_at?: string };
        Update: { follower_id?: string; following_id?: string; created_at?: string };
        Relationships: [];
      };
      profiles: {
        Row: {
          avatar_url: string | null;
          bio: string | null;
          created_at: string;
          display_name: string;
          id: string;
          updated_at: string;
          onboarding_completed: boolean;
          username: string;
        };
        Insert: {
          avatar_url?: string | null;
          bio?: string | null;
          created_at?: string;
          display_name: string;
          id: string;
          updated_at?: string;
          onboarding_completed?: boolean;
          username: string;
        };
        Update: {
          avatar_url?: string | null;
          bio?: string | null;
          created_at?: string;
          display_name?: string;
          id?: string;
          updated_at?: string;
          onboarding_completed?: boolean;
          username?: string;
        };
        Relationships: [];
      };
      theses: {
        Row: {
          market_token_id: string | null;
          user_id: string | null;
          asset_name: string;
          direction: string;
          time_horizon: string;
          target_price: number | null;
          evidence_url: string | null;
          status: string;
          asset: string;
          author_handle: string;
          author_id: string | null;
          author_name: string;
          conviction: number;
          created_at: string;
          evidence: string[];
          expires_at: string | null;
          headline: string;
          horizon: string;
          id: string;
          invalidation: string;
          is_demo: boolean;
          position: string;
          reasoning: string;
          resolution: string | null;
          resolution_accuracy_eligible: boolean | null;
          prediction_outcome: string | null;
          resolution_verified_at: string | null;
          resolution_source: string | null;
          resolved_at: string | null;
          slug: string;
          target: string | null;
          ticker: string;
        };
        Insert: {
          market_token_id?: string | null;
          user_id?: string | null;
          asset_name?: string;
          direction?: string;
          time_horizon?: string;
          target_price?: number | null;
          evidence_url?: string | null;
          status?: string;
          asset?: string;
          author_handle?: string;
          author_id?: string | null;
          author_name?: string;
          conviction: number;
          created_at?: string;
          evidence?: string[];
          expires_at?: string | null;
          headline: string;
          horizon?: string;
          id?: string;
          invalidation: string;
          is_demo?: boolean;
          position?: string;
          reasoning: string;
          resolution?: string | null;
          resolution_accuracy_eligible?: boolean | null;
          prediction_outcome?: string | null;
          resolution_verified_at?: string | null;
          resolution_source?: string | null;
          resolved_at?: string | null;
          slug?: string;
          target?: string | null;
          ticker: string;
        };
        Update: {
          market_token_id?: string | null;
          user_id?: string | null;
          asset_name?: string;
          direction?: string;
          time_horizon?: string;
          target_price?: number | null;
          evidence_url?: string | null;
          status?: string;
          asset?: string;
          author_handle?: string;
          author_id?: string | null;
          author_name?: string;
          conviction?: number;
          created_at?: string;
          evidence?: string[];
          expires_at?: string | null;
          headline?: string;
          horizon?: string;
          id?: string;
          invalidation?: string;
          is_demo?: boolean;
          position?: string;
          reasoning?: string;
          resolution?: string | null;
          resolution_accuracy_eligible?: boolean | null;
          prediction_outcome?: string | null;
          resolution_verified_at?: string | null;
          resolution_source?: string | null;
          resolved_at?: string | null;
          slug?: string;
          target?: string | null;
          ticker?: string;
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
      thesis_updates: {
        Row: {
          user_id: string;
          content: string;
          author_id: string;
          body: string;
          created_at: string;
          id: string;
          thesis_id: string;
        };
        Insert: {
          user_id?: string;
          content?: string;
          author_id?: string;
          body?: string;
          created_at?: string;
          id?: string;
          thesis_id: string;
        };
        Update: {
          user_id?: string;
          content?: string;
          author_id?: string;
          body?: string;
          created_at?: string;
          id?: string;
          thesis_id?: string;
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
      saved_theses: {
        Row: { id: string; user_id: string; thesis_id: string; created_at: string };
        Insert: { id?: string; user_id: string; thesis_id: string; created_at?: string };
        Update: { id?: string; user_id?: string; thesis_id?: string; created_at?: string };
        Relationships: [
          {
            foreignKeyName: "thesis_arch_saved_user_fk";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "thesis_arch_saved_thesis_fk";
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
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      thesis_can_review: { Args: Record<PropertyKey, never>; Returns: boolean };
      thesis_review_resolution: {
        Args: {
          _request_id: string;
          _decision: string;
          _outcome: string;
          _notes: string;
          _source: string;
          _eligible: boolean;
          _price_check?: Json | null;
        };
        Returns: string;
      };
      thesis_follow_counts: {
        Args: { _user_id: string };
        Returns: { followers: number; following: number }[];
      };
      thesis_profile_stats: {
        Args: { _user_id: string };
        Returns: {
          published: number;
          open: number;
          resolved: number;
          expired: number;
          eligible: number;
          correct: number;
        }[];
      };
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
