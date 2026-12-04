import {
  prepareCgReference,
  readCgCandles,
} from "../../supabase/functions/automatic-settlement/coingecko";
import type { CgConfig } from "../../supabase/functions/automatic-settlement/coingecko";
import type { PricePrediction } from "./price-evidence.server";
import { priceEvidenceSchema } from "./resolution-input";

/** New-policy catalog checks use the saved CoinGecko ID, never ticker inference or a fallback. */
export async function checkCgCoinPrice(
  p: PricePrediction,
  fetcher: typeof fetch,
  now: Date,
  config: CgConfig,
) {
  const published = Date.parse(p.created_at),
    deadline = Date.parse(p.expires_at ?? "");
  if (
    !p.market_token_id ||
    !p.target_price ||
    !Number.isFinite(p.target_price) ||
    p.target_price <= 0 ||
    !Number.isFinite(published) ||
    !Number.isFinite(deadline) ||
    deadline <= published ||
    published > now.getTime() ||
    !Number.isFinite(now.getTime()) ||
    !["Bullish", "Bearish"].includes(p.position)
  )
    throw new Error(
      "CoinGecko verification requires an original coin ID, numeric target and valid prediction window.",
    );
  const end = Math.floor(Math.min(now.getTime(), deadline) / 14400_000) * 14400;
  if ((end - 14400) * 1000 < published)
    throw new Error("No fully completed four-hour candle fits the original window.");
  const reference = await prepareCgReference({ coinId: p.market_token_id }, config, fetcher);
  const result = await readCgCandles(reference, end - 14400, end, config, fetcher);
  const candle = result.candles.find((c) => c[0] === end);
  if (!candle)
    throw new Error(
      "The required CoinGecko four-hour candle is missing. No outcome can be inferred.",
    );
  return priceEvidenceSchema.parse({
    provider: "coingecko-coin",
    product: p.market_token_id,
    mode: now.getTime() >= deadline ? "deadline" : "latest_close",
    price: candle[4],
    currency: "USD",
    observedAt: new Date(end * 1000).toISOString(),
    checkedAt: now.toISOString(),
    source: result.source,
    target: p.target_price,
    targetMet: p.position === "Bullish" ? candle[4] >= p.target_price : candle[4] <= p.target_price,
    candle,
  });
}
