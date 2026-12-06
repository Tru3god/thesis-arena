// @vitest-environment node
import { expect, it, vi } from "vitest";
import { getCompiledTransactionMessageDecoder } from "@solana/kit";
import { MEMO_PROGRAM, memoCheckTransaction } from "./memo-check";
import { prepareMemoCheck, verifyMemoCheck } from "./memo-check.server";
import { BOUNTY_GENESIS } from "../research-bounties/model";
const owner = "11111111111111111111111111111112",
  signature = "2".repeat(88);
const memo = "THESIS wallet check v1:00000000-0000-4000-8000-000000000000";
function fixture() {
  const tx = {
    slot: 123,
    meta: { err: null, fee: 5000, innerInstructions: [] },
    transaction: {
      signatures: [signature],
      message: {
        accountKeys: [
          { pubkey: owner, signer: true },
          { pubkey: MEMO_PROGRAM, signer: false },
        ],
        instructions: [{ programId: MEMO_PROGRAM, parsed: memo }],
      },
    },
  };
  const status = { value: [{ err: null as unknown, confirmationStatus: "finalized" }] };
  const rpc = vi.fn(async (method: string) => {
    if (method === "getGenesisHash") return BOUNTY_GENESIS;
    if (method === "getLatestBlockhash")
      return {
        value: { blockhash: "11111111111111111111111111111111", lastValidBlockHeight: 200 },
      };
    if (method === "getFeeForMessage") return { value: 5000 };
    if (method === "getBalance") return { value: 1000000 };
    if (method === "getSignatureStatuses") return status;
    if (method === "getTransaction") return tx;
    throw new Error("Unexpected method");
  });
  return { tx, status, rpc };
}
it("builds a single memo with the owner as the only signer and no transfers", async () => {
  const { rpc } = fixture(),
    q = await prepareMemoCheck(owner, rpc, 100);
  const tx = memoCheckTransaction(q),
    decoded = getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
  if (decoded.version !== 0) throw new Error("Expected v0 transaction");
  expect(Object.keys(tx.signatures)).toEqual([owner]);
  expect(decoded.staticAccounts).toEqual([owner, MEMO_PROGRAM]);
  expect(decoded.instructions).toHaveLength(1);
  expect(new TextDecoder().decode(decoded.instructions[0]!.data!)).toBe(q.memo);
  expect(q.expires).toBe(60100);
  expect(rpc.mock.calls.some(([method]) => method === "sendTransaction")).toBe(false);
});
it("refuses a non-devnet chain before preparing a transaction", async () => {
  const rpc = vi.fn(async () => "mainnet");
  await expect(prepareMemoCheck(owner, rpc)).rejects.toThrow("devnet");
  expect(rpc).toHaveBeenCalledTimes(1);
});
it("reports missing test SOL without requesting an airdrop or broadcasting", async () => {
  const { rpc } = fixture();
  const wrapped = vi.fn(async (method: string) =>
    method === "getBalance" ? { value: 0 } : rpc(method),
  );
  await expect(prepareMemoCheck(owner, wrapped)).rejects.toThrow("devnet test SOL");
  expect(wrapped.mock.calls.map((c) => c[0])).not.toContain("sendTransaction");
});
it("verifies the finalized exact memo and returns the actual fee and slot", async () => {
  const { rpc } = fixture();
  expect(await verifyMemoCheck(owner, signature, memo, rpc)).toEqual({
    status: "verified",
    slot: 123,
    feeLamports: 5000,
  });
});
it("does not treat SDK submission or non-finalized status as verification", async () => {
  const { rpc, status } = fixture();
  status.value[0]!.confirmationStatus = "confirmed";
  expect(await verifyMemoCheck(owner, signature, memo, rpc)).toEqual({ status: "pending" });
  expect(rpc.mock.calls.map((c) => c[0])).not.toContain("getTransaction");
  status.value[0]!.err = { InstructionError: [0, "error"] };
  expect(await verifyMemoCheck(owner, signature, memo, rpc)).toEqual({ status: "failed" });
});
it.each(["owner", "memo", "program", "extra-instruction", "signature"])(
  "rejects mismatched %s",
  async (change) => {
    const { rpc, tx } = fixture();
    if (change === "owner") tx.transaction.message.accountKeys[0]!.pubkey = "other";
    if (change === "memo") tx.transaction.message.instructions[0]!.parsed = "different";
    if (change === "program") tx.transaction.message.instructions[0]!.programId = owner;
    if (change === "extra-instruction")
      tx.transaction.message.instructions.push({ programId: owner, parsed: "transfer" });
    if (change === "signature") tx.transaction.signatures[0] = "other";
    await expect(verifyMemoCheck(owner, signature, memo, rpc)).rejects.toThrow("does not match");
  },
);

it.each([401, 403, 429, 503])(
  "exposes a sanitized RPC HTTP %s failure instead of a generic wallet error",
  async (status) => {
    const { devnetRpc } = await import("../research-bounties/rpc.server");
    const { memoCheckResult } = await import("./memo-check.server");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const rpc = devnetRpc(
        "https://provider.invalid/?api-key=private-credential",
        vi.fn(async () => new Response("private-provider-body", { status })),
      );
      const result = await memoCheckResult("prepare", () => prepareMemoCheck(owner, rpc));
      expect(result.ok).toBe(false);
      if (result.ok) throw new Error("Expected failure");
      expect(result.error).toContain("Devnet RPC");
      expect(result.error).not.toContain("private-credential");
      expect(result.error).not.toContain("private-provider-body");
      expect(JSON.stringify(warn.mock.calls)).not.toContain("provider.invalid");
      expect(warn).toHaveBeenCalledWith("[wallet-memo-check]", {
        phase: "prepare",
        reason: "rpc_failure",
      });
    } finally {
      warn.mockRestore();
    }
  },
);
it("hides unexpected exception details while identifying the failed phase", async () => {
  const { memoCheckResult } = await import("./memo-check.server");
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const r = await memoCheckResult("verify", async () => {
      throw new Error("secret-endpoint-and-body");
    });
    expect(r).toEqual({
      ok: false,
      error: "The devnet check could not complete. Check the wallet-memo-check server logs.",
    });
    expect(warn).toHaveBeenCalledWith("[wallet-memo-check]", {
      phase: "verify",
      reason: "unexpected",
    });
    expect(JSON.stringify(warn.mock.calls)).not.toContain("secret-endpoint-and-body");
  } finally {
    warn.mockRestore();
  }
});
it("retains actionable insufficient-devnet-SOL feedback", async () => {
  const { memoCheckResult } = await import("./memo-check.server");
  const { rpc } = fixture();
  const wrapped = async (method: string) => (method === "getBalance" ? { value: 0 } : rpc(method));
  const result = await memoCheckResult("prepare", () => prepareMemoCheck(owner, wrapped));
  expect(result.ok).toBe(false);
  if (result.ok) throw new Error("Expected failure");
  expect(result.error).toContain("Add devnet test SOL");
});

it("uses the configured server-only devnet provider and verifies its network first", async () => {
  const { memoCheckRpc } = await import("./memo-check.server");
  const endpoint = "https://dedicated.invalid/?api-key=private-test-key";
  const f = vi.fn(
    async (_url: unknown, init?: RequestInit) =>
      new Response(
        JSON.stringify({
          result:
            JSON.parse(String(init?.body)).method === "getGenesisHash"
              ? BOUNTY_GENESIS
              : { value: 50 },
        }),
      ),
  );
  const rpc = memoCheckRpc(f, (name) =>
    name === "WALLET_SOLANA_DEVNET_RPC_URL" ? endpoint : undefined,
  );
  expect(await rpc("getBalance", [owner])).toEqual({ value: 50 });
  expect(f.mock.calls.map((c) => c[0])).toEqual([endpoint, endpoint]);
  expect(f.mock.calls.map((c) => JSON.parse(String(c[1]?.body)).method)).toEqual([
    "getGenesisHash",
    "getBalance",
  ]);
});
it("falls back only to an explicitly configured provider with verified devnet genesis", async () => {
  const { memoCheckRpc } = await import("./memo-check.server");
  const f = vi.fn(async (url: unknown, init?: RequestInit) =>
    url === "https://primary.invalid"
      ? new Response("rejected", { status: 403 })
      : new Response(
          JSON.stringify({
            result:
              JSON.parse(String(init?.body)).method === "getGenesisHash"
                ? BOUNTY_GENESIS
                : { value: 7 },
          }),
        ),
  );
  const rpc = memoCheckRpc(f, (name) =>
    name === "WALLET_SOLANA_DEVNET_RPC_URL"
      ? "https://primary.invalid"
      : "https://fallback.invalid",
  );
  expect(await rpc("getBalance", [owner])).toEqual({ value: 7 });
  expect(f.mock.calls.map((c) => [c[0], JSON.parse(String(c[1]?.body)).method])).toEqual([
    ["https://primary.invalid", "getGenesisHash"],
    ["https://fallback.invalid", "getGenesisHash"],
    ["https://fallback.invalid", "getBalance"],
  ]);
});
it("rejects a dedicated endpoint that serves mainnet without reading the wallet", async () => {
  const { memoCheckRpc } = await import("./memo-check.server");
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const f = vi.fn(async () => new Response(JSON.stringify({ result: "mainnet-genesis" })));
    const rpc = memoCheckRpc(f, (name) =>
      name === "WALLET_SOLANA_DEVNET_RPC_URL" ? "https://wrong.invalid" : undefined,
    );
    await expect(rpc("getBalance", [owner])).rejects.toThrow("not Solana devnet");
    expect(f).toHaveBeenCalledTimes(1);
  } finally {
    warn.mockRestore();
  }
});
