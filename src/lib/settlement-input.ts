import { z } from "zod";
export const settlementRuleSchema = z.enum([
  "reach_close",
  "deadline_close",
  "cg_reach_4h",
  "cg_deadline_4h",
]);
export type SettlementRule = z.infer<typeof settlementRuleSchema>;
export const automatedTokenIds = [
  "bitcoin",
  "ethereum",
  "solana",
  "cardano",
  "avalanche-2",
  "ripple",
  "zcash",
];
export const settlementCriteria = (rule: SettlementRule) =>
  rule.startsWith("cg_")
    ? `Automatic rule: ${rule}. Only CoinGecko USD four-hour closing prices from the saved coin ID or pinned pool and the original target/deadline decide this prediction; no additional invalidation conditions. Candles are evaluated after a 48-hour delay.`
    : `Automatic rule: ${rule}. Only Coinbase USD one-minute closing prices and the original target/deadline decide this prediction; no additional invalidation conditions.`;
