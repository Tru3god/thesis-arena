import { THESIS_IMAGE_BUCKET, THESIS_IMAGE_BYTES, validPngHeader } from "./thesis-image-input";
import { z } from "zod";
import { marketKey, onchainSchema } from "./onchain-input";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import {
  publicationExpiry,
  publicationInputSchema,
  thesisInputSchema,
  type ThesisInput,
} from "./thesis-input";

/** Uses the caller's verified token and RLS, never a service-role client. */
export async function publishRecord(
  client: SupabaseClient<Database>,
  authorId: string,
  input: ThesisInput & {
    access_type?: "free" | "premium" | "super" | undefined;
    public_preview?: string | undefined;
    unlock_price_atomic?: string | undefined;
  },
  publicationId: string = crypto.randomUUID(),
) {
  const data = thesisInputSchema.parse(input);
  const publication = publicationInputSchema.parse({
    ...input,
    ...data,
    publication_id: publicationId,
  });
  const protectedMode = publication.access_type !== "free";
  const publishProtected = async (
    baseline: import("@/integrations/supabase/types").Json | null,
    verificationReference: import("@/integrations/supabase/types").Json | null = null,
  ) => {
    const result = await (client as SupabaseClient).rpc("publish_protected_thesis", {
      _id: publicationId,
      _data: {
        ...publication,
        ...(verificationReference ? { verification_reference: verificationReference } : {}),
      },
      _baseline: baseline,
    });
    if (result.error || !result.data?.[0])
      throw new Error(
        "Could not publish protected research. Check your access type, preview and price, then retry the same submission. The protected publishing database migration must be applied first.",
      );
    return z
      .object({ id: z.string().uuid(), slug: z.string(), created_at: z.string() })
      .parse(result.data[0]);
  };
  const profile = await client.from("profiles").select("id").eq("id", authorId).maybeSingle();
  if (profile.error) throw new Error("Could not verify your profile. Please try again.");
  if (!profile.data) throw new Error("Complete your profile before publishing.");
  const id = z.string().uuid().parse(publicationId);
  // The same attempt ID is retained on retry. Never overwrite immutable content.
  async function existing() {
    const result = await client
      .from("theses")
      .select("*")
      .eq("id", id)
      .eq("author_id", authorId)
      .maybeSingle();
    if (result.error)
      throw new Error("Could not check this publication. Retry with the same submission.");
    if (!result.data) return null;
    const row = result.data;
    if (protectedMode) {
      if (!data.settlement_rule) return publishProtected(null);
      const result = await (client as SupabaseClient).rpc("read_protected_settlement", {
        _thesis_id: id,
      });
      if (result.error)
        throw new Error(
          "Could not check the saved protected grading policy. Retry the same submission.",
        );
      return publishProtected(null, result.data?.automatic?.reference ?? null);
    }
    const matches =
      [
        "asset",
        "ticker",
        "position",
        "headline",
        "reasoning",
        "conviction",
        "horizon",
        "invalidation",
      ].every((key) => row[key as keyof typeof row] === data[key as keyof ThesisInput]) &&
      (row.settlement_rule ?? null) === (data.settlement_rule ?? null) &&
      (row.market_token_id ?? null) === (data.market_token_id ?? null) &&
      (row.market_identity ? marketKey(onchainSchema.parse(row.market_identity)) : null) ===
        (data.market_identity ? marketKey(data.market_identity) : null) &&
      (!data.deadline || Date.parse(row.expires_at ?? "") === Date.parse(data.deadline)) &&
      row.target === (data.target || null) &&
      JSON.stringify(row.evidence) === JSON.stringify(data.evidence) &&
      JSON.stringify(row.image_paths ?? []) === JSON.stringify(data.image_paths ?? []);
    if (!matches)
      throw new Error(
        `This submission was already published at /thesis/${row.slug}. Open that thesis before starting a new submission.`,
      );
    return { id: row.id, slug: row.slug, created_at: row.created_at };
  }
  const prior = await existing();
  if (prior) return prior;
  for (const path of data.image_paths ?? []) {
    if (!path.startsWith(`${authorId}/${id}/`))
      throw new Error("Attach images uploaded for your own thesis.");
    const image = await client.storage.from(THESIS_IMAGE_BUCKET).download(path);
    if (
      image.error ||
      !image.data ||
      image.data.size > THESIS_IMAGE_BYTES ||
      !image.data.size ||
      !validPngHeader(new Uint8Array(await image.data.slice(0, 33).arrayBuffer()))
    )
      throw new Error(
        "An analysis image could not be verified. Upload it again before publishing.",
      );
  }
  if (data.market_identity && data.market_token_id) throw new Error("Choose one market identity.");
  if (data.deadline && Date.parse(data.deadline) <= Date.now())
    throw new Error("Choose a future prediction deadline.");
  let baseline = null;
  if (data.market_identity) {
    const { onchainProvider } = await import("./onchain-market.server");
    const { sameToken } = await import("./market-input");
    const quote = await onchainProvider.snapshot(data.market_identity);
    if (!sameToken(quote, data.asset, data.ticker))
      throw new Error("Token contract does not match the selected asset. Choose it again.");
    baseline = (await import("./market-baseline.server")).signBaseline(id, authorId, quote);
  }
  if (data.market_token_id) {
    const { marketProvider } = await import("./market-data.server");
    const { resolveToken } = await import("./market-input");
    if (
      !resolveToken(await marketProvider.catalog(), data.asset, data.ticker, data.market_token_id)
    )
      throw new Error(
        "Selected token does not match the asset name and ticker. Choose it again or clear token tracking.",
      );
  }
  if (data.market_token_id) {
    try {
      const { unifiedMarketProvider } = await import("./market-data.server");
      const quote = (await unifiedMarketProvider.quotes([data.market_token_id]))[0];
      if (quote && quote.id === data.market_token_id)
        baseline = (await import("./market-baseline.server")).signBaseline(id, authorId, quote);
    } catch {
      /* Publication still works when a baseline quote is unavailable. */
    }
  }
  let verificationReference = null;
  if (data.settlement_rule) {
    const { prepareCgReference, readCgCandles, cgBatchLimit } =
      await import("../../supabase/functions/automatic-settlement/coingecko");
    const { marketConfig } = await import("./market-env.server");
    const config = marketConfig();
    verificationReference = await prepareCgReference(
      data.market_identity
        ? {
            network: data.market_identity.network,
            token: data.market_identity.address,
          }
        : { coinId: data.market_token_id },
      config,
    );
    // Confirm API-plan access before accepting an automatic rule. Gaps still remain pending later.
    const step = verificationReference.intervalSeconds;
    const end =
      Math.floor(
        (Date.now() - verificationReference.confirmationDelaySeconds * 1000) / (step * 1000),
      ) * step;
    const preflight = await readCgCandles(
      verificationReference,
      end -
        step * (verificationReference.kind === "pool" ? cgBatchLimit(verificationReference) : 10),
      end,
      config,
    );
    if (!preflight.candles.length)
      throw new Error(
        "No confirmed Analyst candles are available for this asset. Automatic verification is unavailable.",
      );
  }
  if (protectedMode) return publishProtected(baseline, verificationReference);
  const { deadline, settlement_rule, image_paths, ...record } = data;
  const slug = `thesis-${id}`;
  const result = await client
    .from("theses")
    .insert({
      ...record,
      market_identity: data.market_identity ?? null,
      market_baseline: baseline,
      market_token_id: data.market_token_id ?? null,
      ...(settlement_rule ? { settlement_rule } : {}),
      ...(verificationReference ? { verification_reference: verificationReference } : {}),
      ...(image_paths?.length ? { image_paths } : {}),
      id,
      author_id: authorId,
      user_id: authorId,
      asset_name: data.asset,
      direction: data.position.toLowerCase(),
      time_horizon: data.horizon,
      slug,
      target: data.target || null,
      expires_at: deadline ?? publicationExpiry(data.horizon, new Date()),
    })
    .select("id, slug, created_at")
    .single();
  if (result.error?.code === "23505") {
    const concurrent = await existing();
    if (concurrent) return concurrent;
  }
  if (result.error || !result.data)
    throw new Error(
      "Your thesis could not be published. Retry this submission; it will not create a duplicate.",
    );
  return result.data;
}
