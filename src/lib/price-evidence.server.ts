import { z } from "zod";
import type { PriceEvidence } from "./resolution-input";
import type { OnchainRef } from "./onchain-input";
const assets: Record<string, readonly string[]> = {
  BTC: ["bitcoin", "btc"],
  ETH: ["ethereum", "ether", "eth"],
  SOL: ["solana", "sol"],
  ADA: ["cardano", "ada"],
  AVAX: ["avalanche", "avax"],
  XRP: ["xrp", "ripple"],
};
export type PricePrediction = {
  verification_provider?: string | null;
  market_token_id?: string | null;
  market_identity?: unknown;
  ticker: string;
  asset_name: string;
  position: string;
  target_price: number | null;
  expires_at: string | null;
  created_at: string;
};
const cache = new Map<string, { until: number; evidence: PriceEvidence }>();
/** A target comparison is evidence, never an automatic adjudication of natural-language criteria. */
export async function checkPrice(
  prediction: PricePrediction,
  fetcher: typeof fetch = fetch,
  now = new Date(),
  pool?: OnchainRef,
): Promise<PriceEvidence> {
  if (prediction.verification_provider === "coingecko") {
    const { checkCgCoinPrice, checkCgPoolPrice } =
      await import("./coingecko-price-evidence.server");
    const { marketConfig } = await import("./market-env.server");
    return prediction.market_identity != null
      ? checkCgPoolPrice(prediction, fetcher, now, marketConfig(), pool)
      : checkCgCoinPrice(prediction, fetcher, now, marketConfig());
  }
  // An explicit contract must never fall back to a same-ticker Coinbase asset.
  if (prediction.market_identity != null) {
    const { checkContractPrice } = await import("./contract-price-evidence.server");
    const { marketConfig } = await import("./market-env.server");
    return checkContractPrice(prediction, fetcher, now, marketConfig(), pool);
  }
  if (pool)
    throw new Error("A pool cannot be attached to a prediction without a contract identity.");
  const ticker = prediction.ticker.toUpperCase();
  if (!assets[ticker]?.includes(prediction.asset_name.trim().toLowerCase()))
    throw new Error(
      "Automatic checks are unavailable for this asset identity. Use independent evidence.",
    );
  const target = prediction.target_price;
  const published = new Date(prediction.created_at).getTime();
  const deadline = prediction.expires_at ? new Date(prediction.expires_at).getTime() : NaN;
  if (
    !target ||
    !Number.isFinite(target) ||
    target <= 0 ||
    !Number.isFinite(deadline) ||
    !Number.isFinite(published) ||
    deadline <= published
  )
    throw new Error(
      "Automatic checks require an unambiguous numeric target and a valid original deadline.",
    );
  if (!["Bullish", "Bearish"].includes(prediction.position))
    throw new Error("Unsupported prediction direction.");
  const mode = now.getTime() >= deadline ? "deadline" : "live";
  const product = `${ticker}-USD`;
  const end = Math.floor(deadline / 60_000) * 60;
  const bucket = end - 60;
  // A candle from before publication is never usable as evidence for this prediction.
  if (mode === "deadline" && bucket * 1000 < new Date(prediction.created_at).getTime())
    throw new Error("No fully completed candle fits within this prediction's original window.");
  const url = new URL(
    `https://api.exchange.coinbase.com/products/${product}/${mode === "live" ? "ticker" : "candles"}`,
  );
  if (mode === "deadline") {
    url.searchParams.set("granularity", "60");
    url.searchParams.set("start", new Date(bucket * 1000).toISOString());
    url.searchParams.set("end", new Date(end * 1000).toISOString());
  }
  const key = `${url.href}:${target}:${prediction.position}`;
  const cached = fetcher === fetch ? cache.get(key) : null;
  if (
    cached &&
    cached.until > now.getTime() &&
    new Date(cached.evidence.observedAt).getTime() >= published
  )
    return cached.evidence;
  let response: Response;
  try {
    response = await fetcher(url.href, {
      headers: { Accept: "application/json" },
      // Edge runtimes support manual; non-2xx responses below reject redirects.
      redirect: "manual",
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new Error(
      "The price provider could not be reached. Retry later or use independent evidence.",
    );
  }
  if (!response.ok)
    throw new Error(
      "The price provider is unavailable or rate-limited. Retry later or supply independent evidence.",
    );
  let raw: unknown;
  try {
    raw = await response.json();
  } catch {
    throw new Error("The price provider returned unreadable data. Use independent evidence.");
  }
  let price: number;
  let observedAt: string;
  if (mode === "live") {
    const parsed = z
      .object({
        price: z.string(),
        time: z.string().datetime({ offset: true }),
      })
      .safeParse(raw);
    if (!parsed.success)
      throw new Error("The provider returned invalid quote data. Use independent evidence.");
    price = Number(parsed.data.price);
    observedAt = parsed.data.time;
    const timestamp = new Date(observedAt).getTime();
    if (
      timestamp < published ||
      timestamp > now.getTime() + 60_000 ||
      now.getTime() - timestamp > 5 * 60_000
    )
      throw new Error(
        "The provider returned a stale or future-dated quote, or one preceding publication. Use independent evidence.",
      );
  } else {
    const parsed = z.array(z.array(z.number().finite()).min(5)).safeParse(raw);
    if (!parsed.success)
      throw new Error("The provider returned invalid historical data. Use independent evidence.");
    const candle = parsed.data.find((row) => row[0] === bucket);
    if (!candle)
      throw new Error(
        "The required historical candle is missing. No outcome can be inferred from missing data.",
      );
    price = candle[4]!;
    observedAt = new Date(end * 1000).toISOString();
    if (price < candle[1]! || price > candle[2]!)
      throw new Error("The provider returned inconsistent candle prices.");
  }
  if (!Number.isFinite(price) || price <= 0)
    throw new Error("The provider returned an invalid price.");
  const evidence: PriceEvidence = {
    provider: "coinbase",
    product,
    mode,
    price,
    currency: "USD",
    observedAt,
    checkedAt: now.toISOString(),
    source: url.href,
    target,
    targetMet: prediction.position === "Bullish" ? price >= target : price <= target,
  };
  if (fetcher === fetch) {
    if (cache.size >= 200) cache.clear();
    cache.set(key, { until: now.getTime() + 120_000, evidence });
  }
  return evidence;
}
