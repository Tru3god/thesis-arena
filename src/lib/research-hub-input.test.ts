import { describe, expect, it } from "vitest";
import {
  researchRequestInput,
  researchRewardPreview,
  researchAwardTotals,
} from "./research-hub-input";
const valid = {
  id: "11111111-1111-4111-8111-111111111111",
  revision: 0,
  kind: "bounty",
  title: "Solana report",
  brief: "Compare adoption",
  deliverables: "Evidence-backed research",
  judging_criteria: "Evidence, including contrary findings",
  topic: "$SOL",
  budget: "100",
  winner_count: 3,
  deadline: "2027-01-01T12:00:00Z",
  result_visibility: "public",
};
describe("research requests", () => {
  it("accepts multiple winners and keeps required criteria", () => {
    expect(researchRequestInput.parse(valid).winner_count).toBe(3);
    expect(researchRequestInput.safeParse({ ...valid, judging_criteria: " " }).success).toBe(false);
  });
  it("rejects invalid winner limits and commission multiplicity", () => {
    for (const count of [0, 51, 1.5])
      expect(researchRequestInput.safeParse({ ...valid, winner_count: count }).success).toBe(false);
    expect(researchRequestInput.safeParse({ ...valid, kind: "commission" }).success).toBe(false);
    expect(
      researchRequestInput.safeParse({ ...valid, kind: "commission", winner_count: 1 }).success,
    ).toBe(true);
  });
  it("does not accept claimed funding or author impersonation fields", () => {
    for (const extra of [{ status: "funded" }, { user_id: valid.id }, { transaction: "fake" }])
      expect(researchRequestInput.safeParse({ ...valid, ...extra }).success).toBe(false);
  });
  it("bounds USDC budgets and rejects invalid representations", () => {
    for (const budget of ["0.1", "1000000.000001", "1e3", "-1", "NaN", "1.1234567"])
      expect(researchRequestInput.safeParse({ ...valid, budget }).success).toBe(false);
  });
  it("conserves every micro-USDC across the fee and all winner slots", () => {
    for (const budget of ["1", "100.000001", "1000000"])
      for (const winners of [1, 3, 7, 50]) {
        const result = researchRewardPreview(budget, winners);
        expect(result.rewards.length).toBe(winners);
        expect(
          result.rewards.reduce((sum, value) => sum + BigInt(value), BigInt(result.platform)),
        ).toBe(BigInt(result.gross));
        const rewards = result.rewards.map(BigInt);
        expect(rewards[0]! - rewards.at(-1)!).toBeLessThanOrEqual(1n);
      }
  });
  it("never previews negative or unsupported payouts", () => {
    expect(() => researchRewardPreview("-1", 3)).toThrow();
    expect(() => researchRewardPreview("100", 0)).toThrow();
    expect(() => researchRewardPreview("100", 51)).toThrow();
  });
});

describe("awarded-only research fees", () => {
  it("shares the bounty cap across paid slots and refunds the full unused gross amount", () => {
    const result = researchAwardTotals("100", 2, [0]);
    expect(result).toEqual({ researcher: "49950000", platform: "50000", refund: "50000000" });
    expect(researchAwardTotals("100", 2, [])).toEqual({
      researcher: "0",
      platform: "0",
      refund: "100000000",
    });
  });
  it("conserves every atomic unit for under-filled awards", () => {
    for (const winners of [1, 3, 7, 50])
      for (let paid = 0; paid <= winners; paid++) {
        const totals = researchAwardTotals(
          "100.000003",
          winners,
          Array.from({ length: paid }, (_, i) => i),
        );
        expect(BigInt(totals.researcher) + BigInt(totals.platform) + BigInt(totals.refund)).toBe(
          100000003n,
        );
      }
  });
  it("rejects double awards and invalid slots", () => {
    for (const slots of [[0, 0], [-1], [3], [0.5]])
      expect(() => researchAwardTotals("100", 3, slots)).toThrow();
  });
});
