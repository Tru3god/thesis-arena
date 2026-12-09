import { protectedSettlement } from "./protected-settlement";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServerFn } from "@tanstack/react-start";
import { queryOptions } from "@tanstack/react-query";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { imagePathsSchema, THESIS_IMAGE_BUCKET } from "./thesis-image-input";
const original = z.object({
  settlement: z.unknown().optional(),
  body: z.object({
    format: z.literal("thesis-original-v1"),
    reasoning: z.string(),
    invalidation: z.string(),
    target: z.string(),
    evidence: z.array(z.string()),
  }),
  image_paths: imagePathsSchema,
  updates: z.array(z.object({ id: z.string().uuid(), text: z.string(), date: z.string() })),
  comments: z.array(
    z.object({
      id: z.string().uuid(),
      text: z.string(),
      author: z.string(),
      handle: z.string(),
      date: z.string(),
    }),
  ),
});
export const readProtectedThesis = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((value: unknown) => z.object({ thesisId: z.string().uuid() }).strict().parse(value))
  .handler(async ({ data, context }) => {
    const { setResponseHeader } = await import("@tanstack/react-start/server");
    setResponseHeader("Cache-Control", "private, no-store");
    const result = await (context.supabase as SupabaseClient).rpc("read_protected_thesis", {
      _id: data.thesisId,
    });
    if (result.error) throw new Error("Could not check research access. Please retry.");
    if (!result.data) return null;
    const parsed = original.parse(result.data);
    let images: { path: string; url: string }[] = [];
    if (parsed.image_paths.length) {
      // Caller RLS applies. Short-lived links are never placed in public feed data.
      const links = await context.supabase.storage
        .from(THESIS_IMAGE_BUCKET)
        .createSignedUrls(parsed.image_paths, 60);
      if (
        links.error ||
        links.data?.length !== parsed.image_paths.length ||
        links.data.some((image) => image.error || !image.signedUrl)
      )
        throw new Error("Could not load protected analysis images. Please retry.");
      images = links.data.map((image) => ({ path: image.path!, url: image.signedUrl! }));
    }
    return {
      body: parsed.body,
      updates: parsed.updates,
      comments: parsed.comments,
      images,
      settlement: parsed.settlement ? protectedSettlement(parsed.settlement) : null,
    };
  });
export const protectedThesisQuery = (thesisId: string, userId: string | undefined) =>
  queryOptions({
    queryKey: ["protected-thesis", thesisId, userId],
    queryFn: () => readProtectedThesis({ data: { thesisId } }),
    gcTime: 0,
    staleTime: 0,
    refetchInterval: 30_000,
    retry: false,
  });
