import {
  prepareCgReference,
  readCgCandles,
} from "../../supabase/functions/automatic-settlement/coingecko";
import type { CgConfig } from "../../supabase/functions/automatic-settlement/coingecko";
import type { PricePrediction } from "./price-evidence.server";
import { priceEvidenceSchema } from "./resolution-input";
import { onchainSchema } from "./onchain-input";

/** Independent reviews also use confirmed Analyst closes; a comparison does not itself grant accuracy. */
export async function checkCgCoinPrice(
  p: PricePrediction,
  fetcher: typeof fetch,
  now: Date,
  config: CgConfig,
) {
  return checkCgPrice(p, fetcher, now, config);
}
export async function checkCgPoolPrice(
  p: PricePrediction,
  fetcher: typeof fetch,
  now: Date,
  config: CgConfig,
  selectedPool?: unknown,
) {
  return checkCgPrice(p, fetcher, now, config, selectedPool);
}
async function checkCgPrice(
  p: PricePrediction,
  fetcher: typeof fetch,
  now: Date,
  config: CgConfig,
  selectedPool?: unknown,
) {
  const published = Date.parse(p.created_at),
    deadline = Date.parse(p.expires_at ?? "");
  if (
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
      "CoinGecko Analyst verification requires an original identity, numeric target and valid window.",
    );
  const identity = p.market_identity == null ? null : onchainSchema.parse(p.market_identity);
  const pool = selectedPool == null ? null : onchainSchema.parse(selectedPool);
  if (pool && (!identity || pool.network !== identity.network))
    throw new Error("Use a pool on the original token network.");
  if (!identity && !p.market_token_id) throw new Error("An original CoinGecko ID is required.");
  const reference = await prepareCgReference(
    identity
      ? {
          network: identity.network,
          token: identity.address,
          ...(pool ? { pool: pool.address } : {}),
        }
      : { coinId: p.market_token_id! },
    config,
    fetcher,
  );
  const step = reference.intervalSeconds,
    confirmedUntil =
      Math.floor((now.getTime() - reference.confirmationDelaySeconds * 1000) / (step * 1000)) *
      step;
  const deadlineEnd = Math.floor(deadline / (step * 1000)) * step;
  const deadlineMode = now.getTime() >= deadline;
  if (deadlineMode && confirmedUntil < deadlineEnd)
    throw new Error("The original deadline candle is awaiting its 48-hour confirmation delay.");
  const end = deadlineMode ? deadlineEnd : Math.min(confirmedUntil, deadlineEnd);
  if ((end - step) * 1000 < published)
    throw new Error(
      "No fully completed candle has passed the 48-hour confirmation delay within the original window.",
    );
  const result = await readCgCandles(reference, end - step, end, config, fetcher),
    candle = result.candles.find((c) => c[0] === end);
  if (!candle)
    throw new Error(
      "The required confirmed CoinGecko Analyst candle is missing. No outcome can be inferred.",
    );
  const common = {
    price: candle[4],
    currency: "USD",
    observedAt: new Date(end * 1000).toISOString(),
    checkedAt: now.toISOString(),
    source: result.source,
    target: p.target_price,
    targetMet: p.position === "Bullish" ? candle[4] >= p.target_price : candle[4] <= p.target_price,
    mode: deadlineMode ? "deadline" : "latest_close",
    candle,
    intervalSeconds: step,
    confirmationDelaySeconds: reference.confirmationDelaySeconds,
  };
  return priceEvidenceSchema.parse(
    reference.kind === "coin"
      ? { ...common, provider: "coingecko-coin", product: reference.coinId }
      : {
          ...common,
          provider: "coingecko-onchain",
          product: reference.token,
          identity: { network: reference.network, address: reference.token },
          pool: { network: reference.network, address: reference.pool },
          tokenSide: reference.side,
          poolReserveUsd: result.poolReserveUsd,
          poolSelection: pool ? "reviewer_pinned_pool" : "highest_reserve_at_check",
          candleFormat: "close_seconds_open_high_low_close_volume",
        },
  );
}
