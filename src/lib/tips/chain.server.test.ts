// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { Keypair, VersionedTransaction } from "@solana/web3.js";
import { createHash } from "node:crypto";
import { getBase58Decoder } from "@solana/kit";
import { buildTip, tipMessageDigest, treasuryAddress, verifyTipTransaction } from "./chain.server";
import { tipInput, tipSplit } from "./input";
import { USDC } from "@/lib/wallet/usdc";
const mocks = vi.hoisted(() => ({ balances: vi.fn(), sol: vi.fn(), checkNetwork: vi.fn() }));
vi.mock("@/lib/wallet/chain.server", () => mocks);
const owner = Keypair.generate().publicKey.toBase58(),
  creator = Keypair.generate().publicKey.toBase58(),
  treasury = Keypair.generate().publicKey.toBase58(),
  source = Keypair.generate().publicKey.toBase58();
beforeEach(() => {
  vi.resetAllMocks();
  mocks.balances.mockResolvedValue({
    assets: [
      { id: "native", balance: "10000000" },
      { id: source, source: USDC.solana, decimals: 6, balance: "10000000", supported: true },
    ],
  });
  mocks.sol.mockImplementation(async (method: string) => {
    if (method === "getAccountInfo") return { value: null };
    if (method === "getMinimumBalanceForRentExemption") return 2039280;
    if (method === "getLatestBlockhash")
      return {
        value: { blockhash: Keypair.generate().publicKey.toBase58(), lastValidBlockHeight: 100 },
      };
    if (method === "getFeeForMessage") return { value: 5000 };
    if (method === "simulateTransaction") return { value: { err: null } };
    throw new Error(method);
  });
});
it("calculates a capped one-percent split using integer amounts and rejects unsupported precision", () => {
  expect(tipSplit("1.23456")).toEqual({
    gross: "1234560",
    creator: "1222215",
    platform: "12345",
    feePolicy: "usdc-1pct-cap-0.10-v1",
  });
  for (const amount of ["0", "0.09", "1.000001", "10001", "NaN", "-1"])
    expect(() => tipSplit(amount)).toThrow();
});
it("builds both USDC transfers and a unique tip memo in one simulated transaction", async () => {
  const q = await buildTip("11111111-1111-4111-8111-111111111111", owner, creator, treasury, "1");
  const tx = VersionedTransaction.deserialize(new Uint8Array(q.transfer.transaction as number[]));
  // Quotes issued before the server decoder fix must remain verifiable.
  const oldDigest = createHash("sha256")
    .update(
      JSON.stringify({
        header: tx.message.header,
        accounts: tx.message.staticAccountKeys.map((k) => k.toBase58()),
        instructions: tx.message.compiledInstructions.map((i) => ({
          program: i.programIdIndex,
          accounts: [...i.accountKeyIndexes],
          data: Buffer.from(i.data).toString("hex"),
        })),
      }),
    )
    .digest("hex");
  expect(q.digest).toBe(oldDigest);
  const transfers = tx.message.compiledInstructions.filter(
    (i) => i.data[0] === 12 && i.data.length === 10,
  );
  expect(transfers.map((i) => Buffer.from(i.data).readBigUInt64LE(1))).toEqual([990000n, 10000n]);
  expect(tx.message.staticAccountKeys[0]!.toBase58()).toBe(owner);
  expect(Buffer.from(tx.message.compiledInstructions.at(-1)!.data).toString()).toContain(
    "THESIS tip 11111111",
  );
  expect(q.transfer.fee).toBe("5000");
  expect(q.transfer.rent).toBe("4078560");
  expect(mocks.sol).toHaveBeenCalledWith("simulateTransaction", expect.any(Array));
});
it("verifies finalized success and rejects changed amounts, recipients, extra instructions and missing metadata", async () => {
  const q = await buildTip(crypto.randomUUID(), owner, creator, treasury, "1");
  const bytes = new Uint8Array(q.transfer.transaction as number[]);
  const result = {
    meta: { err: null },
    slot: 100,
    transaction: [Buffer.from(bytes).toString("base64"), "base64"] as [string, string],
  };
  expect(verifyTipTransaction(result, q.digest)).toBe("confirmed");
  expect(
    verifyTipTransaction(
      { ...result, meta: { err: { InstructionError: [0, "failure"] } } },
      q.digest,
    ),
  ).toBe("failed");
  expect(() => verifyTipTransaction({ ...result, meta: null }, q.digest)).toThrow();
  expect(() => verifyTipTransaction(result, q.digest, "2".repeat(64))).toThrow(
    "signature does not match",
  );
  const signed = VersionedTransaction.deserialize(bytes);
  signed.signatures[0] = new Uint8Array(64).fill(7);
  expect(
    verifyTipTransaction(
      { ...result, transaction: [Buffer.from(signed.serialize()).toString("base64"), "base64"] },
      q.digest,
      getBase58Decoder().decode(signed.signatures[0]),
    ),
  ).toBe("confirmed");
  for (const mutate of [
    (tx: VersionedTransaction) => {
      const data = tx.message.compiledInstructions.find((i) => i.data[0] === 12)!.data;
      data[1] = data[1]! ^ 1;
    },
    (tx: VersionedTransaction) => {
      tx.message.staticAccountKeys[1] = Keypair.generate().publicKey;
    },
    (tx: VersionedTransaction) => {
      tx.message.compiledInstructions.push(tx.message.compiledInstructions.at(-1)!);
    },
  ]) {
    const tx = VersionedTransaction.deserialize(bytes);
    mutate(tx);
    expect(() =>
      verifyTipTransaction(
        { ...result, transaction: [Buffer.from(tx.serialize()).toString("base64"), "base64"] },
        q.digest,
      ),
    ).toThrow("does not match");
  }
  const refreshed = VersionedTransaction.deserialize(bytes);
  refreshed.message.recentBlockhash = Keypair.generate().publicKey.toBase58();
  expect(tipMessageDigest(refreshed.serialize())).toBe(q.digest);
  const another = await buildTip(crypto.randomUUID(), owner, creator, treasury, "1");
  expect(() => verifyTipTransaction(result, another.digest)).toThrow("does not match");
});
it("fails closed for missing treasury, self-tips, lookalike USDC, insufficient USDC and SOL", async () => {
  vi.stubEnv("THESIS_TIPS_ENABLED", "false");
  expect(() => treasuryAddress()).toThrow("not available");
  await expect(buildTip(crypto.randomUUID(), owner, owner, treasury, "1")).rejects.toThrow(
    "different wallets",
  );
  for (const assets of [
    [
      { id: "native", balance: "10000000" },
      { id: source, source: creator, decimals: 6, balance: "10000000", supported: true },
    ],
    [
      { id: "native", balance: "10000000" },
      { id: source, source: USDC.solana, decimals: 6, balance: "100", supported: true },
    ],
    [
      { id: "native", balance: "1" },
      { id: source, source: USDC.solana, decimals: 6, balance: "10000000", supported: true },
    ],
  ]) {
    mocks.balances.mockResolvedValue({ assets });
    await expect(buildTip(crypto.randomUUID(), owner, creator, treasury, "1")).rejects.toThrow(
      /Insufficient/,
    );
  }
});

it("rejects client-selected publisher, treasury and payment status", () => {
  const input = { id: crypto.randomUUID(), thesisId: crypto.randomUUID(), amount: "1" };
  expect(tipInput.parse(input)).toEqual(input);
  for (const field of ["creatorAddress", "treasuryAddress", "status", "signature", "payerId"])
    expect(() => tipInput.parse({ ...input, [field]: "forged" })).toThrow();
});

it("separates direct checkout proofs from tips even for the same ID and amount", async () => {
  const id = crypto.randomUUID();
  const tip = await buildTip(id, owner, creator, treasury, "1");
  const checkout = await buildTip(id, owner, creator, treasury, "1", `THESIS checkout ${id}`);
  const bytes = new Uint8Array(checkout.transfer.transaction as number[]);
  const tx = VersionedTransaction.deserialize(bytes);
  expect(Buffer.from(tx.message.compiledInstructions.at(-1)!.data).toString()).toBe(
    `THESIS checkout ${id}`,
  );
  expect(checkout.digest).not.toBe(tip.digest);
  expect(() =>
    verifyTipTransaction(
      {
        meta: { err: null },
        slot: 123,
        transaction: [Buffer.from(bytes).toString("base64"), "base64"],
      },
      tip.digest,
    ),
  ).toThrow("does not match");
});
