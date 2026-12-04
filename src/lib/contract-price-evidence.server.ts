import { z } from "zod";
import { marketKey, onchainSchema, type OnchainRef } from "./onchain-input";
import { priceEvidenceSchema, type PriceEvidence } from "./resolution-input";
import type { PricePrediction } from "./price-evidence.server";

const networks = {
  solana: "solana",
  ethereum: "eth",
  base: "base",
  bsc: "bsc",
  arbitrum: "arbitrum",
  polygon: "polygon_pos",
};
const relationship = z.object({ data: z.object({ id: z.string() }) });
const poolsSchema = z.object({
  data: z
    .array(
      z.object({
        id: z.string(),
        attributes: z.object({
          address: z.string(),
          reserve_in_usd: z.union([z.string(), z.number()]).nullable(),
        }),
        relationships: z.object({
          base_token: relationship,
          quote_token: relationship,
        }),
      }),
    )
    .max(100),
});
const candleSchema = z.tuple([
  z.number().int(),
  z.number().finite().positive(),
  z.number().finite().positive(),
  z.number().finite().positive(),
  z.number().finite().positive(),
  z.number().finite().nonnegative(),
]);
const historySchema = z.object({
  data: z.object({
    attributes: z.object({ ohlcv_list: z.array(candleSchema).max(1000) }),
  }),
  meta: z.object({
    base: z.object({ address: z.string() }),
    quote: z.object({ address: z.string() }),
  }),
});

/** Contract-specific evidence for independent review, not an outcome or a reach-target oracle. */
export async function checkContractPrice(
  prediction: PricePrediction,
  fetcher: typeof fetch,
  now: Date,
  config: { proKey?: string | undefined; demoKey?: string | undefined },
  pinnedPool?: OnchainRef,
): Promise<PriceEvidence> {
  const parsed = onchainSchema.safeParse(prediction.market_identity);
  if (!parsed.success)
    throw new Error("The original token identity is invalid. Use independent evidence.");
  const ref = parsed.data;
  const target = prediction.target_price;
  const published = Date.parse(prediction.created_at);
  const deadline = Date.parse(prediction.expires_at ?? "");
  if (
    !target ||
    !Number.isFinite(target) ||
    target <= 0 ||
    !Number.isFinite(published) ||
    !Number.isFinite(deadline) ||
    deadline <= published ||
    !Number.isFinite(now.getTime()) ||
    published > now.getTime()
  )
    throw new Error(
      "Price evidence requires a numeric target and valid original publication/deadline.",
    );
  if (!["Bullish", "Bearish"].includes(prediction.position))
    throw new Error("Unsupported prediction direction.");
  const mode = now.getTime() >= deadline ? "deadline" : "latest_close";
  const end = Math.floor(Math.min(deadline, now.getTime()) / 60_000) * 60;
  const bucket = end - 60;
  if (bucket * 1000 < published)
    throw new Error("No fully completed candle fits within this prediction's original window.");
  if (!config.proKey && !config.demoKey)
    throw new Error("CoinGecko contract evidence is not configured. Use independent evidence.");
  const base = config.proKey
    ? "https://pro-api.coingecko.com/api/v3/onchain"
    : "https://api.coingecko.com/api/v3/onchain";
  const headers: Record<string, string> = config.proKey
    ? { "x-cg-pro-api-key": config.proKey }
    : { "x-cg-demo-api-key": config.demoKey! };
  async function request(url: string) {
    try {
      const response = await fetcher(url, {
        headers,
        redirect: "error",
        signal: AbortSignal.timeout(8000),
      });
      if (response.ok) return await response.json();
    } catch {
      /* Never return provider bodies or credentials to the browser. */
    }
    throw new Error("CoinGecko evidence is unavailable or rate-limited. No outcome was inferred.");
  }
  const network = networks[ref.network];
  const same = (a: string, b: string) =>
    ref.network === "solana" ? a === b : a.toLowerCase() === b.toLowerCase();
  const tokenId = `${network}_${ref.address}`;
  const pin = pinnedPool ? onchainSchema.parse(pinnedPool) : null;
  if (pin && pin.network !== ref.network)
    throw new Error("Review pool belongs to a different network.");
  const response = pin
    ? await request(`${base}/networks/${network}/pools/${pin.address}`)
    : await request(`${base}/networks/${network}/tokens/${ref.address}/pools`);
  const rawPools = poolsSchema.safeParse(pin ? { data: [response?.data] } : response);
  if (!rawPools.success) throw new Error("CoinGecko returned invalid pool evidence.");
  const pools = rawPools.data.data
    .flatMap((p) => {
      const pool = onchainSchema.safeParse({
        network: ref.network,
        address: p.attributes.address,
      });
      const reserve = Number(p.attributes.reserve_in_usd);
      if (
        !pool.success ||
        !same(p.id, `${network}_${pool.data.address}`) ||
        !Number.isFinite(reserve) ||
        reserve <= 0
      )
        return [];
      if (pin && !same(pool.data.address, pin.address)) return [];
      const side = same(p.relationships.base_token.data.id, tokenId)
        ? ("base" as const)
        : same(p.relationships.quote_token.data.id, tokenId)
          ? ("quote" as const)
          : null;
      return side ? [{ pool: pool.data, reserve, side }] : [];
    })
    .sort((a, b) => b.reserve - a.reserve || a.pool.address.localeCompare(b.pool.address));
  const selected = pools[0];
  if (!selected)
    throw new Error("No matching liquid pool was available for the original token identity.");
  const url = new URL(`${base}/networks/${network}/pools/${selected.pool.address}/ohlcv/minute`);
  url.search = new URLSearchParams({
    aggregate: "1",
    limit: "2",
    currency: "usd",
    token: selected.side,
    before_timestamp: String(end - 1),
    include_empty_intervals: "false",
  }).toString();
  const history = historySchema.safeParse(await request(url.href));
  if (!history.success) throw new Error("CoinGecko returned invalid historical evidence.");
  if (!same(history.data.meta[selected.side].address, ref.address))
    throw new Error("Historical evidence belongs to a different token contract.");
  const candles = history.data.data.attributes.ohlcv_list.filter((row) => row[0] === bucket);
  if (candles.length !== 1)
    throw new Error(
      "The exact required historical candle is missing or duplicated. No outcome can be inferred.",
    );
  const candle = candles[0]!;
  const [, open, high, low, close, volume] = candle;
  if (low > high || open < low || open > high || close < low || close > high || volume <= 0)
    throw new Error(
      "The required candle is inconsistent or has no trading volume. Use independent evidence.",
    );
  return priceEvidenceSchema.parse({
    provider: "coingecko-onchain",
    product: marketKey(ref),
    identity: ref,
    pool: selected.pool,
    poolReserveUsd: selected.reserve,
    poolSelection: pin ? "reviewer_pinned_pool" : "highest_reserve_at_check",
    tokenSide: selected.side,
    candle,
    mode,
    price: close,
    currency: "USD",
    observedAt: new Date(end * 1000).toISOString(),
    checkedAt: now.toISOString(),
    source: url.href,
    target,
    targetMet: prediction.position === "Bullish" ? close >= target : close <= target,
  });
}
