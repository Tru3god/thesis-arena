// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { Keypair } from "@solana/web3.js";
import { getTransactionDecoder, getCompiledTransactionMessageDecoder } from "@solana/kit";
import { balances, quote, transactionStatus, checkNetwork } from "./chain.server";
import { walletResult } from "./errors";
const s = vi.hoisted(() => ({
  chainId: 1,
  balance: 1000000000000000000n,
  read: vi.fn(),
  fetch: vi.fn(),
}));
vi.mock("viem", async (original) => ({
  ...(await original<typeof import("viem")>()),
  createPublicClient: () => ({
    getChainId: async () => s.chainId,
    getBalance: async () => s.balance,
    readContract: s.read,
    estimateGas: async () => 21000n,
    estimateFeesPerGas: async () => ({ maxFeePerGas: 50n }),
    getTransaction: async () => ({ from: "0x" + "a".repeat(40) }),
    getTransactionReceipt: async () => ({ status: "success", blockNumber: 100n }),
    getBlockNumber: async () => 103n,
  }),
}));
vi.mock("viem/op-stack", () => ({ estimateL1Fee: async () => 20n }));
const owner = "0x" + "a".repeat(40),
  recipient = "0x" + "b".repeat(40),
  contract = "0x" + "c".repeat(40);
beforeEach(() => {
  vi.resetAllMocks();
  s.chainId = 1;
  s.balance = 1000000000000000000n;
  vi.stubGlobal("fetch", s.fetch);
  vi.stubEnv("ETHERSCAN_API_KEY", "");
  s.read.mockImplementation(async ({ functionName }: { functionName: string }) =>
    functionName === "decimals" ? 6 : functionName === "symbol" ? "TOKEN" : 10000000n,
  );
});
it("rejects a wrong-chain RPC before trusting balances", async () => {
  s.chainId = 56;
  await expect(balances("ethereum", owner, [])).rejects.toThrow("Wrong network");
});
it("prepares only an exact native transfer to the specified recipient", async () => {
  const q = await quote(
    { network: "ethereum", asset: "native", recipient, amount: "0.100000000000000001" },
    owner,
  );
  expect(q.atomic).toBe("100000000000000001");
  expect(q.transaction).toEqual({
    to: "0xbBbBBBBbbBBBbbbBbbBbbbbBBbBbbbbBbBbbBBbB",
    value: q.atomic,
    data: "0x",
    gas: "21000",
  });
  expect(q.fee).toBe("1050000");
});
it("includes Base L1 data fees and rejects insufficient native fee balance", async () => {
  s.chainId = 8453;
  const q = await quote({ network: "base", asset: "native", recipient, amount: "0.1" }, owner);
  expect(q.fee).toBe("1050020");
  s.balance = 100000000000000000n;
  await expect(
    quote({ network: "base", asset: "native", recipient, amount: "0.1" }, owner),
  ).rejects.toThrow("Insufficient native balance");
});
it("encodes an ERC-20 transfer rather than paying an arbitrary platform destination", async () => {
  const q = await quote(
    { network: "ethereum", asset: contract, recipient, amount: "1.234567" },
    owner,
  );
  expect(q.atomic).toBe("1234567");
  expect(Array.isArray(q.transaction)).toBe(false);
  if (!Array.isArray(q.transaction)) {
    expect(q.transaction.to.toLowerCase()).toBe(contract);
    expect(q.transaction.value).toBe("0");
    expect(q.transaction.data.startsWith("0xa9059cbb")).toBe(true);
    expect(q.transaction.data.slice(34, 74)).toBe(recipient.slice(2));
  }
});
it("does not leak provider secrets through errors", async () => {
  s.read.mockRejectedValue(new Error("Provider failed with secret api-token-123"));
  const r = await walletResult(() =>
    quote({ network: "ethereum", asset: contract, recipient, amount: "1" }, owner),
  );
  expect(r.ok).toBe(false);
  expect(JSON.stringify(r)).not.toContain("api-token");
});
it("builds a Solana mainnet transfer with only the intended instruction and exact fee", async () => {
  const sender = Keypair.generate().publicKey.toBase58(),
    dest = Keypair.generate().publicKey.toBase58();
  s.fetch.mockImplementation(async (_url: unknown, init: { body: string }) => {
    const { method } = JSON.parse(init.body);
    const results: Record<string, unknown> = {
      getGenesisHash: "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d",
      getAccountInfo: { value: null },
      getBalance: { value: 2500000000 },
      getTokenAccountsByOwner: { value: [] },
      getLatestBlockhash: {
        value: { blockhash: "11111111111111111111111111111111", lastValidBlockHeight: 120 },
      },
      getFeeForMessage: { value: 5000 },
      simulateTransaction: { value: { err: null } },
    };
    return Response.json({ jsonrpc: "2.0", id: 1, result: results[method] });
  });
  const q = await quote(
    { network: "solana", asset: "native", recipient: dest, amount: "0.000000001" },
    sender,
  );
  expect(q.atomic).toBe("1");
  expect(q.fee).toBe("5000");
  expect(q.rent).toBe("0");
  expect(Array.isArray(q.transaction)).toBe(true);
  const tx = getTransactionDecoder().decode(new Uint8Array(q.transaction as number[])),
    message = getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
  if (message.version !== 0) throw new Error("Expected a version-zero transfer");
  expect(message.staticAccounts[0]).toBe(sender);
  expect(message.instructions).toHaveLength(1);
  expect(message.staticAccounts[message.instructions[0]!.programAddressIndex]).toBe(
    "11111111111111111111111111111111",
  );
});
it("does not label an unrelated Solana transaction as the user's sent transfer", async () => {
  s.fetch.mockImplementation(async (_url: unknown, init: { body: string }) => {
    const { method } = JSON.parse(init.body);
    return Response.json({
      result:
        method === "getGenesisHash"
          ? "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d"
          : method === "getSignatureStatuses"
            ? { value: [{ err: null, confirmationStatus: "finalized" }] }
            : { transaction: { message: { accountKeys: [{ pubkey: "other-owner" }] } } },
    });
  });
  await expect(transactionStatus("solana", "expected-owner", "2".repeat(88))).rejects.toThrow(
    "not from your wallet",
  );
});

it("accepts the full Solana mainnet genesis hash and rejects shortened or other networks", async () => {
  s.fetch.mockResolvedValueOnce(
    Response.json({ result: "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d" }),
  );
  await expect(checkNetwork("solana")).resolves.toBeUndefined();
  for (const hash of ["5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp", "EtWTRABZaYq6iMfeYKouRu166VU2xqa1"]) {
    s.fetch.mockResolvedValueOnce(Response.json({ result: hash }));
    await expect(checkNetwork("solana")).rejects.toThrow("Wrong network");
  }
});
it("automatically checks Circle USDC on Base without requiring a token import", async () => {
  s.chainId = 8453;
  const r = await balances("base", owner, []);
  expect(
    r.assets.some(
      (a) =>
        a.symbol === "USDC" && a.id.toLowerCase() === "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
    ),
  ).toBe(true);
});
it("labels official Solana USDC by mint rather than a generic SPL prefix", async () => {
  const solOwner = Keypair.generate().publicKey.toBase58();
  s.fetch.mockImplementation(async (_url: unknown, init: { body: string }) => {
    const { method, params } = JSON.parse(init.body);
    const result =
      method === "getGenesisHash"
        ? "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d"
        : "getBalance" === method
          ? { value: 1000000000 }
          : method === "getTokenAccountsByOwner"
            ? {
                value:
                  params[1].programId === "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
                    ? [
                        {
                          pubkey: Keypair.generate().publicKey.toBase58(),
                          account: {
                            data: {
                              parsed: {
                                info: {
                                  owner: solOwner,
                                  mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
                                  state: "initialized",
                                  tokenAmount: { amount: "125500000", decimals: 6 },
                                },
                              },
                            },
                          },
                        },
                      ]
                    : [],
              }
            : null;
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }));
  });
  const r = await balances("solana", solOwner, []);
  expect(r.assets.find((a) => a.symbol === "USDC")?.balance).toBe("125500000");
});
