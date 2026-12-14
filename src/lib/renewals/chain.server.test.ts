// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { Keypair, VersionedTransaction } from "@solana/web3.js";
import { address, getBase58Decoder } from "@solana/kit";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import { buildRenewalTransaction, verifyRenewalTransaction, MAX_RENEWAL_FEE } from "./chain.server";
import { USDC } from "@/lib/wallet/usdc";
const rpc = vi.hoisted(() => ({ sol: vi.fn(), checkNetwork: vi.fn() }));
vi.mock("@/lib/wallet/chain.server", () => rpc);
const t = {
  subscriptionId: crypto.randomUUID(),
  payer: Keypair.generate().publicKey.toBase58(),
  creator: Keypair.generate().publicKey.toBase58(),
  treasury: Keypair.generate().publicKey.toBase58(),
  amountAtomic: "1000000",
  policyOwnerId: "policy-owner",
};
beforeEach(async () => {
  vi.resetAllMocks();
  const owners = new Map<string, string>();
  for (const owner of [t.payer, t.creator, t.treasury])
    owners.set(
      (
        await findAssociatedTokenPda({
          owner: address(owner),
          mint: address(USDC.solana!),
          tokenProgram: TOKEN_PROGRAM_ADDRESS,
        })
      )[0],
      owner,
    );
  rpc.sol.mockImplementation(async (method: string, params: unknown[]) => {
    if (method === "getAccountInfo")
      return {
        value: {
          owner: TOKEN_PROGRAM_ADDRESS,
          data: {
            parsed: {
              info: {
                mint: USDC.solana,
                owner: owners.get(String(params[0])),
                state: "initialized",
              },
            },
          },
        },
      };
    if (method === "getTokenAccountBalance") return { value: { amount: "1000000", decimals: 6 } };
    if (method === "getSlot") return 100;
    if (method === "getLatestBlockhash")
      return {
        value: { blockhash: Keypair.generate().publicKey.toBase58(), lastValidBlockHeight: 300 },
      };
    if (method === "getFeeForMessage") return { value: 5000 };
    if (method === "getBalance") return { value: 100000 };
    if (method === "simulateTransaction") return { value: { err: null } };
    throw new Error(method);
  });
});
it("builds exactly two native-USDC transfers, with correct recipients, no memo or account creation", async () => {
  const built = await buildRenewalTransaction(t),
    tx = VersionedTransaction.deserialize(Buffer.from(built.transaction, "base64"));
  expect(tx.message.compiledInstructions).toHaveLength(2);
  expect(tx.message.staticAccountKeys[0]!.toBase58()).toBe(t.payer);
  expect(
    tx.message.compiledInstructions.map((i) => Buffer.from(i.data).readBigUInt64LE(1)),
  ).toEqual([900000n, 100000n]);
  for (const i of tx.message.compiledInstructions) {
    expect(tx.message.staticAccountKeys[i.programIdIndex]!.toBase58()).toBe(TOKEN_PROGRAM_ADDRESS);
    expect(i.data[0]).toBe(12);
    expect(i.data[9]).toBe(6);
  }
  expect(rpc.sol).toHaveBeenCalledWith("simulateTransaction", expect.any(Array));
});
it("verifies the exact finalized message/signature and rejects blockhash changes, extra transfers, fees and old proofs", async () => {
  const built = await buildRenewalTransaction(t),
    tx = VersionedTransaction.deserialize(Buffer.from(built.transaction, "base64"));
  tx.signatures[0] = new Uint8Array(64).fill(8);
  const signature = getBase58Decoder().decode(tx.signatures[0]!);
  const proof = {
    meta: { err: null, fee: 5000 },
    slot: 101,
    transaction: [Buffer.from(tx.serialize()).toString("base64"), "base64"] as [string, string],
  };
  expect(verifyRenewalTransaction(proof, built.transaction, built.digest, signature, 100)).toBe(
    "confirmed",
  );
  expect(
    verifyRenewalTransaction(
      { ...proof, meta: { err: { InstructionError: [1, "failure"] }, fee: 5000 } },
      built.transaction,
      built.digest,
      signature,
      100,
    ),
  ).toBe("failed");
  for (const changed of [
    { ...proof, slot: 99 },
    { ...proof, meta: { err: null, fee: MAX_RENEWAL_FEE + 1 } },
    { ...proof, meta: { err: null } },
    { ...proof, meta: null },
  ])
    expect(() =>
      verifyRenewalTransaction(changed, built.transaction, built.digest, signature, 100),
    ).toThrow();
  expect(() =>
    verifyRenewalTransaction(proof, built.transaction, built.digest, "2".repeat(64), 100),
  ).toThrow();
  tx.message.recentBlockhash = Keypair.generate().publicKey.toBase58();
  expect(() =>
    verifyRenewalTransaction(
      { ...proof, transaction: [Buffer.from(tx.serialize()).toString("base64"), "base64"] },
      built.transaction,
      built.digest,
      signature,
      100,
    ),
  ).toThrow();
});
it.each(["missing", "frozen", "wrong-mint", "insufficient", "fee", "simulation"])(
  "fails closed for %s preflight",
  async (kind) => {
    const normal = rpc.sol.getMockImplementation()!;
    rpc.sol.mockImplementation(async (method: string, params: unknown[]) => {
      if (method === "getAccountInfo" && kind === "missing") return { value: null };
      if (method === "getAccountInfo" && (kind === "frozen" || kind === "wrong-mint")) {
        const r = await normal(method, params);
        r.value.data.parsed.info[kind === "frozen" ? "state" : "mint"] = "bad";
        return r;
      }
      if (method === "getTokenAccountBalance" && kind === "insufficient")
        return { value: { amount: "999999", decimals: 6 } };
      if (method === "getFeeForMessage" && kind === "fee") return { value: 10001 };
      if (method === "simulateTransaction" && kind === "simulation")
        return { value: { err: "failed" } };
      return normal(method, params);
    });
    await expect(buildRenewalTransaction(t)).rejects.toThrow();
  },
);

it("builds capped-fee transfers only for the explicitly saved new policy", async () => {
  const built = await buildRenewalTransaction({ ...t, feePolicy: "usdc-1pct-cap-0.10-v1" });
  const tx = VersionedTransaction.deserialize(Buffer.from(built.transaction, "base64"));
  expect(
    tx.message.compiledInstructions.map((i) => Buffer.from(i.data).readBigUInt64LE(1)),
  ).toEqual([990000n, 10000n]);
});
