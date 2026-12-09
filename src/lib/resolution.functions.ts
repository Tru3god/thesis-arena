import { createServerFn } from "@tanstack/react-start";
import { queryOptions } from "@tanstack/react-query";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requestResolutionSchema, reviewResolutionSchema } from "./resolution-input";
import { publicRefresh } from "./feed-input";
import { recordedSettlementClose, type SettlementStatus } from "./settlement-display";
const target = z.object({ thesisId: z.string().uuid() });
export const getResolutionHistory = createServerFn({ method: "GET" })
  .validator((input: unknown) =>
    target.extend({ page: z.number().int().min(0).max(100000).default(0) }).parse(input),
  )
  .handler(async ({ data }) => {
    const { publicClient } = await import("./thesis-db.server");
    const sb = publicClient();
    const [history, thesis, pending, automatic] = await Promise.all([
      sb
        .from("thesis_resolution_requests")
        .select("*")
        .eq("thesis_id", data.thesisId)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(data.page * 20, data.page * 20 + 20),
      sb
        .from("theses")
        .select(
          "position,prediction_outcome,resolution_verified_at,resolution_source,resolution_accuracy_eligible,target_price,expires_at,created_at,invalidation,verification_provider",
        )
        .eq("id", data.thesisId)
        .eq("is_demo", false)
        .maybeSingle(),
      sb
        .from("thesis_resolution_requests")
        .select("*")
        .eq("thesis_id", data.thesisId)
        .eq("status", "pending")
        .maybeSingle(),
      sb.rpc("thesis_settlement_status", { _thesis_id: data.thesisId }),
    ]);
    if (
      (automatic.error && automatic.error.code !== "PGRST202") ||
      history.error ||
      thesis.error ||
      pending.error
    )
      throw new Error("Could not load resolution history. Please retry.");
    const ids = [
      ...new Set(
        (history.data ?? []).flatMap((row) =>
          row.reviewed_by ? [row.author_id, row.reviewed_by] : [row.author_id],
        ),
      ),
    ];
    const people = ids.length
      ? await sb.from("profiles").select("id,username").in("id", ids)
      : null;
    if (people?.error) throw new Error("Could not load review identities.");
    const handles = new Map((people?.data ?? []).map((person) => [person.id, person.username]));
    const automaticStatus = automatic.data as SettlementStatus | null;
    let settlementClose = null;
    let settlementEvidenceUnavailable = false;
    if (
      automaticStatus?.rule &&
      thesis.data?.resolution_verified_at &&
      thesis.data.resolution_source &&
      thesis.data.prediction_outcome
    ) {
      const receipt = await sb
        .from("thesis_settlement_evidence")
        .select("source,outcome,range_start,range_end,candles,candle_format")
        .eq("thesis_id", data.thesisId)
        .eq("outcome", thesis.data.prediction_outcome)
        .eq("source", thesis.data.resolution_source)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      settlementClose = recordedSettlementClose(thesis.data, automaticStatus, receipt.data);
      settlementEvidenceUnavailable = !!receipt.error || !settlementClose;
    }
    return {
      automatic: automaticStatus,
      settlementClose,
      settlementEvidenceUnavailable,
      pending: pending.data,
      hasMore: (history.data?.length ?? 0) > 20,
      requests: (history.data ?? []).slice(0, 20).map((row) => ({
        ...row,
        authorHandle: handles.get(row.author_id) ?? null,
        reviewerHandle: row.reviewed_by ? (handles.get(row.reviewed_by) ?? null) : null,
      })),
      thesis: thesis.data,
    };
  });
export const canReview = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const result = await context.supabase.rpc("thesis_can_review");
    if (result.error) throw new Error("Could not verify reviewer access.");
    return result.data === true;
  });
export const requestResolution = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => requestResolutionSchema.parse(input))
  .handler(async ({ data, context }) => {
    const payload = {
      id: data.id,
      thesis_id: data.thesisId,
      author_id: context.userId,
      claimed_outcome: data.outcome,
      explanation: data.explanation,
      evidence_url: data.evidenceUrl,
    };
    async function existing() {
      const prior = await context.supabase
        .from("thesis_resolution_requests")
        .select("*")
        .eq("id", data.id)
        .eq("author_id", context.userId)
        .maybeSingle();
      if (prior.error) throw new Error("Could not confirm the previous submission. Retry later.");
      if (!prior.data) return null;
      if (
        Object.entries(payload).some(
          ([key, value]) => prior.data![key as keyof typeof prior.data] !== value,
        )
      )
        throw new Error(
          "This submission was already saved with different content. Refresh the resolution record before submitting another request.",
        );
      return prior.data.id;
    }
    const prior = await existing();
    if (prior) return prior;
    const result = await context.supabase
      .from("thesis_resolution_requests")
      .insert(payload)
      .select("id")
      .single();
    if (result.error?.code === "23505") {
      const recovered = await existing();
      if (recovered) return recovered;
      throw new Error(
        "This thesis already has a pending request. Wait for its review before submitting another.",
      );
    }
    if (result.error || !result.data)
      throw new Error(
        "Could not submit this request. Only the author of an unresolved thesis can submit it.",
      );
    return result.data.id;
  });
export const getPriceEvidence = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => target.parse(input))
  .handler(async ({ data, context }) => {
    const thesis = await context.supabase
      .from("theses")
      .select("*")
      .eq("id", data.thesisId)
      .eq("is_demo", false)
      .single();
    if (thesis.error) throw new Error("Could not load the original prediction.");
    if (thesis.data.author_id !== context.userId) {
      const reviewer = await context.supabase.rpc("thesis_can_review");
      if (reviewer.error || !reviewer.data)
        throw new Error("Only the author or a reviewer can request a price check.");
    }
    const { checkPrice } = await import("./price-evidence.server");
    return checkPrice(thesis.data);
  });
export const reviewResolution = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => reviewResolutionSchema.parse(input))
  .handler(async ({ data, context }) => {
    // Check access before making any external market-data request.
    const role = await context.supabase.rpc("thesis_can_review");
    if (role.error || !role.data) throw new Error("Reviewer access required.");
    const request = await context.supabase
      .from("thesis_resolution_requests")
      .select("*")
      .eq("id", data.requestId)
      .single();
    if (request.error) throw new Error("Could not load this resolution request.");
    if (request.data.author_id === context.userId)
      throw new Error("You cannot review your own thesis.");
    if (request.data.status !== "pending")
      throw new Error("This request has already been reviewed.");
    let snapshot = null;
    if (data.decision === "approved" && (data.includePriceCheck || data.eligible)) {
      const thesis = await context.supabase
        .from("theses")
        .select("*")
        .eq("id", request.data.thesis_id)
        .single();
      if (thesis.error) throw new Error("Could not load the original prediction.");
      if (
        thesis.data.verification_provider === "coingecko" &&
        data.eligible &&
        !data.includePriceCheck
      )
        throw new Error(
          "New accuracy results require a fresh CoinGecko price check. Check the price and attach its evidence.",
        );
      if (data.includePriceCheck) {
        if (thesis.data.market_identity && !data.pricePool)
          throw new Error(
            "Check the contract price and select its pool before attaching evidence.",
          );
        const { checkPrice } = await import("./price-evidence.server");
        snapshot = await checkPrice(thesis.data, fetch, new Date(), data.pricePool);
      }
    }
    const result = await context.supabase.rpc("thesis_review_resolution", {
      _request_id: data.requestId,
      _decision: data.decision,
      _outcome: data.outcome,
      _notes: data.notes,
      _source: data.source,
      _eligible: data.eligible,
      _price_check: snapshot,
    });
    if (result.error) {
      const safe = [
        "already been reviewed",
        "already resolved",
        "not eligible",
        "cannot review your own",
      ].some((part) => result.error!.message.includes(part));
      throw new Error(
        safe
          ? result.error.message
          : "Could not finalize this review. Confirm the source, original criteria and eligibility, then retry.",
      );
    }
    return result.data;
  });
export const listReviewQueue = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) =>
    z.object({ page: z.number().int().min(0).max(100000) }).parse(input),
  )
  .handler(async ({ data, context }) => {
    const role = await context.supabase.rpc("thesis_can_review");
    if (role.error || !role.data) throw new Error("Reviewer access required.");
    const rows = await context.supabase
      .from("thesis_resolution_requests")
      .select("id,thesis_id,claimed_outcome,created_at")
      .eq("status", "pending")
      .neq("author_id", context.userId)
      .order("created_at")
      .order("id")
      .range(data.page * 20, data.page * 20 + 20);
    if (rows.error) throw new Error("Could not load the review queue.");
    const ids = rows.data.map((row) => row.thesis_id);
    const theses = ids.length
      ? await context.supabase.from("theses").select("id,slug,headline,ticker").in("id", ids)
      : null;
    if (theses?.error) throw new Error("Could not load the original theses.");
    const byId = new Map((theses?.data ?? []).map((thesis) => [thesis.id, thesis]));
    return {
      requests: rows.data
        .slice(0, 20)
        .map((row) => ({ ...row, thesis: byId.get(row.thesis_id) ?? null })),
      hasMore: rows.data.length > 20,
    };
  });
export const resolutionHistoryQuery = (thesisId: string, page = 0) =>
  queryOptions({
    ...publicRefresh,
    queryKey: ["resolution-history", thesisId, page],
    queryFn: () => getResolutionHistory({ data: { thesisId, page } }),
  });
export const reviewerQuery = (userId: string) =>
  queryOptions({
    ...publicRefresh,
    queryKey: ["reviewer-access", userId],
    queryFn: () => canReview(),
    gcTime: 0,
  });
export const reviewQueueQuery = (userId: string, page: number) =>
  queryOptions({
    ...publicRefresh,
    queryKey: ["review-queue", userId, page],
    queryFn: () => listReviewQueue({ data: { page } }),
    gcTime: 0,
  });
