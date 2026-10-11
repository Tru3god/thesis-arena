import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { researchRequestInput } from "./research-hub-input";
import { priceAtomic } from "./research-price";
import { researchHubClient } from "./research-hub-db";

export const listResearchRequests = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) =>
    z.object({ page: z.number().int().min(0).max(10000).default(0) }).parse(input),
  )
  .handler(async ({ data, context }) => {
    const result = await researchHubClient(context.supabase)
      .from("research_request_drafts")
      .select("*")
      .eq("user_id", context.userId)
      .order("updated_at", { ascending: false })
      .order("id", { ascending: false })
      .range(data.page * 20, data.page * 20 + 20);
    if (result.error) throw new Error("Research requests could not load. Please retry.");
    return { items: (result.data ?? []).slice(0, 20), hasMore: (result.data?.length ?? 0) > 20 };
  });

export const saveResearchRequest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => researchRequestInput.parse(input))
  .handler(async ({ data, context }) => {
    const deadline = new Date(data.deadline).getTime();
    if (deadline <= Date.now() || deadline > Date.now() + 2 * 366 * 86400000)
      throw new Error("Choose a future deadline within two years.");
    const { budget, revision, ...fields } = data;
    const row = { ...fields, budget_atomic: Number(priceAtomic(budget)) };
    const result =
      revision === 0
        ? await researchHubClient(context.supabase)
            .from("research_request_drafts")
            .insert({ ...row, user_id: context.userId })
            .select("*")
            .single()
        : await researchHubClient(context.supabase)
            .from("research_request_drafts")
            .update({
              kind: row.kind,
              title: row.title,
              brief: row.brief,
              deliverables: row.deliverables,
              judging_criteria: row.judging_criteria,
              topic: row.topic,
              budget_atomic: row.budget_atomic,
              winner_count: row.winner_count,
              deadline: row.deadline,
              result_visibility: row.result_visibility,
            })
            .eq("id", data.id)
            .eq("user_id", context.userId)
            .eq("revision", revision)
            .select("*")
            .maybeSingle();
    if (result.error)
      throw new Error(
        result.error.code === "23505"
          ? "This draft was already saved. Reload your requests before editing it."
          : "Could not save the request. Check the fields and deadline, then retry.",
      );
    if (!result.data)
      throw new Error("This draft changed elsewhere. Reload your requests before editing it.");
    return result.data;
  });

export const deleteResearchRequest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) =>
    z
      .object({ id: z.string().uuid(), revision: z.number().int().positive() })
      .strict()
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const result = await researchHubClient(context.supabase)
      .from("research_request_drafts")
      .delete()
      .eq("id", data.id)
      .eq("user_id", context.userId)
      .eq("revision", data.revision)
      .select("id")
      .maybeSingle();
    if (result.error || !result.data)
      throw new Error("Could not delete the draft. Reload your requests and retry.");
  });
