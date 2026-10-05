import { z } from "zod";
export const settlementRuleSchema = z.enum(["reach_close", "deadline_close"]);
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
  `Automatic rule: ${rule}. Only Coinbase USD one-minute closing prices and the original target/deadline decide this prediction; no additional invalidation conditions.`;
