import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { TokenQuote } from "./market-input";
const baselineSchema = z.object({
  thesisId: z.string().uuid(),
  authorId: z.string().uuid(),
  identity: z.string(),
  price: z.number().finite().positive(),
  observedAt: z.string().datetime(),
  source: z.string(),
  signature: z.string().regex(/^[a-f0-9]{64}$/),
});
function digest(payload: object, secret: string) {
  return createHmac("sha256", secret).update(JSON.stringify(payload)).digest("hex");
}
export function signBaseline(
  thesisId: string,
  authorId: string,
  quote: TokenQuote,
  secret = process.env["THESIS_MARKET_SIGNING_SECRET"],
) {
  const age = Date.now() - Date.parse(quote.updatedAt);
  if (
    !secret ||
    secret.length < 32 ||
    !quote.price ||
    !Number.isFinite(age) ||
    age < -60000 ||
    age > 300000
  )
    return null;
  const payload = {
    thesisId,
    authorId,
    identity: quote.id,
    price: quote.price,
    observedAt: quote.updatedAt,
    source: quote.source ?? "CoinGecko",
  };
  return { ...payload, signature: digest(payload, secret) };
}
export function verifyBaseline(
  value: unknown,
  row: { id: string; author_id: string | null; created_at: string },
  identity: string,
  secret = process.env["THESIS_MARKET_SIGNING_SECRET"],
) {
  const parsed = baselineSchema.safeParse(value);
  if (!parsed.success || !secret || secret.length < 32) return null;
  const { signature, ...payload } = parsed.data;
  const distance = Date.parse(row.created_at) - Date.parse(payload.observedAt);
  if (
    payload.thesisId !== row.id ||
    payload.authorId !== row.author_id ||
    payload.identity !== identity ||
    distance < -60000 ||
    distance > 300000
  )
    return null;
  return timingSafeEqual(Buffer.from(signature, "hex"), Buffer.from(digest(payload, secret), "hex"))
    ? payload
    : null;
}
