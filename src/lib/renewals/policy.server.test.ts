import { describe, expect, it } from "vitest";
import { Keypair } from "@solana/web3.js";
import { renewalPolicy, verifyRenewalPolicy, canRevokeAllSigners } from "./policy.server";
const terms = {
  subscriptionId: "00000000-0000-4000-8000-000000000001",
  payer: Keypair.generate().publicKey.toBase58(),
  creator: Keypair.generate().publicKey.toBase58(),
  treasury: Keypair.generate().publicKey.toBase58(),
  amountAtomic: "3000000",
  policyOwnerId: "separate-policy-owner",
};
describe("restricted renewal policy", () => {
  it("pins native USDC, source, authority, destinations and exact 90/10 shares", async () => {
    const p = await renewalPolicy(terms);
    expect(p.name.length).toBeLessThanOrEqual(50);
    expect(p.ownerId).toBe(terms.policyOwnerId);
    expect(p.rules).toHaveLength(2);
    expect(
      p.rules.map((r) => r.conditions.find((c) => c.field === "TransferChecked.amount")?.value),
    ).toEqual(["2700000", "300000"]);
    for (const rule of p.rules) {
      expect(rule.method).toBe("signAndSendTransaction");
      expect(rule.conditions.find((c) => c.field === "TransferChecked.authority")?.value).toBe(
        terms.payer,
      );
      expect(rule.conditions.find((c) => c.field === "TransferChecked.mint")?.value).toBe(
        "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
      );
      expect(rule.conditions.find((c) => c.field === "instructionName")?.value).toBe(
        "TransferChecked",
      );
    }
  });
  it.each(["0", "99999", "3000001", "10000000001", "1e6", "-100000", "03000000"])(
    "rejects invalid amount %s",
    async (amountAtomic) => {
      await expect(renewalPolicy({ ...terms, amountAtomic })).rejects.toThrow();
    },
  );
  it("rejects self/overlapping recipients and missing policy owner", async () => {
    await expect(renewalPolicy({ ...terms, creator: terms.payer })).rejects.toThrow();
    await expect(renewalPolicy({ ...terms, policyOwnerId: "" })).rejects.toThrow();
  });
  it("allows reordered semantic equivalents but rejects weakened or extra rules", async () => {
    const expected = await renewalPolicy(terms);
    const actual = {
      ...expected,
      ownerId: terms.policyOwnerId,
      rules: structuredClone(expected.rules),
    };
    actual.rules.reverse().forEach((r) => r.conditions.reverse());
    expect(() => verifyRenewalPolicy(actual, expected)).not.toThrow();
    const changes = [
      (p: typeof actual) => {
        p.ownerId = "other-owner";
      },
      (p: typeof actual) => {
        p.chainType = "ethereum";
      },
      (p: typeof actual) => {
        p.rules[0]!.conditions.pop();
      },
      (p: typeof actual) => {
        p.rules[0]!.conditions[0]!.operator = "lte";
      },
      (p: typeof actual) => {
        p.rules.push({
          name: "export",
          method: "exportPrivateKey",
          action: "ALLOW",
          conditions: [],
        });
      },
      (p: typeof actual) => {
        p.rules.push({
          name: "anything",
          method: "signAndSendTransaction",
          action: "ALLOW",
          conditions: [],
        });
      },
    ];
    for (const change of changes) {
      const weakened = structuredClone(actual);
      change(weakened);
      expect(() => verifyRenewalPolicy(weakened, expected)).toThrow();
    }
  });
  it("does not permit remove-all to revoke unrelated signers", () => {
    expect(canRevokeAllSigners([{ signerId: "agreed" }], "agreed")).toBe(true);
    expect(canRevokeAllSigners([{ signerId: "agreed" }, { signerId: "other" }], "agreed")).toBe(
      false,
    );
    expect(canRevokeAllSigners([], "agreed")).toBe(false);
    expect(canRevokeAllSigners([{ signerId: "other" }], "agreed")).toBe(false);
  });
});

it("pins the new capped split without weakening saved legacy recipient permissions", async () => {
  const current = await renewalPolicy({
    ...terms,
    amountAtomic: "25000000",
    feePolicy: "usdc-1pct-cap-0.10-v1",
  });
  expect(
    current.rules.map((r) => r.conditions.find((c) => c.field === "TransferChecked.amount")?.value),
  ).toEqual(["24900000", "100000"]);
  const legacy = await renewalPolicy({ ...terms, amountAtomic: "25000000" });
  expect(
    legacy.rules.map((r) => r.conditions.find((c) => c.field === "TransferChecked.amount")?.value),
  ).toEqual(["22500000", "2500000"]);
  expect(() => verifyRenewalPolicy({ ...legacy, ownerId: terms.policyOwnerId }, current)).toThrow();
});
