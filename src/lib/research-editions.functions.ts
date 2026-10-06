import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export const editionOffers = createServerFn({ method: "GET" })
  .validator((d: unknown) => z.object({ thesisId: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    const { publicClient } = await import("./thesis-db.server");
    const sb = publicClient();
    const versions = await sb
      .from("research_versions")
      .select("id,edition,change_summary,created_at")
      .eq("thesis_id", data.thesisId)
      .order("edition", { ascending: false })
      .limit(100);
    if (versions.error) throw new Error("Could not load research editions.");
    if (!versions.data?.length) return { editions: [], enabled: false };
    const [offers, assets] = await Promise.all([
      sb
        .from("research_offers")
        .select("id,version_id,description,asset_id,amount_atomic")
        .in(
          "version_id",
          versions.data.map((v) => v.id),
        )
        .order("created_at", { ascending: false })
        .limit(500),
      sb.rpc("research_payment_assets"),
    ]);
    if (offers.error || assets.error) throw new Error("Could not load research offers.");
    return {
      enabled: false,
      editions: versions.data.map((v) => ({
        ...v,
        offers: (offers.data ?? [])
          .filter((o) => o.version_id === v.id)
          .map((o) => ({
            ...o,
            amountAtomic: String(o.amount_atomic),
            asset: assets.data?.find((a) => a.id === o.asset_id) ?? null,
          })),
      })),
    };
  });
export const readEdition = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ versionId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const r = await context.supabase.rpc("read_research_version", { _version_id: data.versionId });
    if (r.error) throw new Error("Could not load this research edition.");
    return r.data?.[0] ?? null;
  });

export const createResearchListing = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) =>
    z
      .object({
        versionId: z.string().uuid(),
        offerId: z.string().uuid(),
        thesisId: z.string().uuid(),
        summary: z.string().max(1000),
        content: z.string().trim().min(40).max(50000),
        description: z.string().trim().min(1).max(1000),
        amountAtomic: z.string().regex(/^[1-9][0-9]{0,15}$/),
      })
      .strict()
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const { splitResearchPayment } = await import("./escrow-accounting");
    splitResearchPayment(data.amountAtomic);
    const r = await context.supabase.rpc("create_research_listing", {
      _version_id: data.versionId,
      _offer_id: data.offerId,
      _thesis_id: data.thesisId,
      _summary: data.summary,
      _content: data.content,
      _description: data.description,
      _amount_atomic: data.amountAtomic,
    });
    if (r.error)
      throw new Error(
        "Could not publish this edition. Retry with the same content; original theses and existing editions cannot be edited.",
      );
    return { offerId: z.string().uuid().parse(r.data) };
  });
