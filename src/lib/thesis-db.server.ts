import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import type { Thesis, ThesisStatus } from "./theses";
import { onchainSchema } from "./onchain-input";

export type ThesisRow = Database["public"]["Tables"]["theses"]["Row"] & {
  access_type?: string;
  protected_version_id?: string | null;
  unlock_price_atomic?: number | null;
};

/** Anonymous, session-less client for public reads (RLS applies as anon). */
export function publicClient() {
  const key = (process.env["SUPABASE_PUBLISHABLE_KEY"] ||
    process.env["VITE_SUPABASE_PUBLISHABLE_KEY"] ||
    process.env["SUPABASE_ANON_KEY"])!;
  const url = (process.env["SUPABASE_URL"] || process.env["VITE_SUPABASE_URL"])!;
  return createClient<Database>(url, key, {
    auth: { storage: undefined, persistSession: false, autoRefreshToken: false },
    global: {
      fetch: (input, init) => {
        const h = new Headers(init?.headers);
        if (key.startsWith("sb_") && h.get("Authorization") === `Bearer ${key}`)
          h.delete("Authorization");
        h.set("apikey", key);
        return fetch(input, { ...init, headers: h });
      },
    },
  });
}

export function thesisStatus(
  row: Pick<ThesisRow, "resolved_at" | "expires_at">,
  updateCount: number,
): ThesisStatus {
  if (row.resolved_at) return "Resolved";
  if (row.expires_at && new Date(row.expires_at).getTime() < Date.now()) return "Expired";
  if (updateCount > 0) return "Updated";
  return "Open";
}

export function mapThesis(
  row: ThesisRow,
  extra: { agree: number; disagree: number; comments: number; updates: number },
): Thesis {
  return {
    accessType:
      row.access_type === "premium" || row.access_type === "super" ? row.access_type : "free",
    protectedVersionId: row.protected_version_id ?? null,
    unlockPriceAtomic: row.unlock_price_atomic == null ? null : String(row.unlock_price_atomic),
    id: row.slug,
    uuid: row.id,
    authorId: row.author_id,
    asset: row.asset,
    ticker: row.ticker,
    marketTokenId: row.market_token_id,
    marketIdentity: onchainSchema.safeParse(row.market_identity).data ?? null,
    position: row.position === "Bearish" ? "Bearish" : "Bullish",
    headline: row.headline,
    reasoning: row.reasoning,
    conviction: row.conviction,
    horizon: row.horizon,
    expiresAt: row.expires_at,
    target: row.target ?? undefined,
    evidence: row.evidence,
    invalidation: row.invalidation,
    author: row.author_name,
    handle: row.author_handle,
    date: row.created_at,
    status: thesisStatus(row, extra.updates),
    resolution: row.resolution,
    demo: row.is_demo,
    updates: [],
    votes: { agree: extra.agree, disagree: extra.disagree },
    comments: [],
    commentCount: extra.comments,
    imageCount: row.image_paths?.length ?? 0,
  };
}
