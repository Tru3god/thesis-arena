import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";

export type ResearchRequestDraft = {
  id: string;
  user_id: string;
  kind: "commission" | "bounty";
  title: string;
  brief: string;
  deliverables: string;
  judging_criteria: string;
  topic: string;
  budget_atomic: number;
  winner_count: number;
  deadline: string;
  result_visibility: "public" | "private";
  status: "draft";
  revision: number;
  created_at: string;
  updated_at: string;
};
type Writable = Pick<
  ResearchRequestDraft,
  | "kind"
  | "title"
  | "brief"
  | "deliverables"
  | "judging_criteria"
  | "topic"
  | "budget_atomic"
  | "winner_count"
  | "deadline"
  | "result_visibility"
>;
type ResearchHubDatabase = Database & {
  public: {
    Tables: {
      research_request_drafts: {
        Row: ResearchRequestDraft;
        Insert: Writable & { id: string; user_id: string };
        Update: Partial<Writable>;
        Relationships: [
          {
            foreignKeyName: "research_request_drafts_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
    };
  };
};
/** Additive migration typing until the Cloud-generated schema includes this table.
 * Retains the same authenticated client, token and RLS context; no elevated key.
 */
export function researchHubClient(client: SupabaseClient<Database>) {
  return client as unknown as SupabaseClient<ResearchHubDatabase>;
}
