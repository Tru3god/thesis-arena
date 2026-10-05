// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import bs58 from "bs58";
import { Keypair } from "@solana/web3.js";
import { checkoutFixture } from "@/test/checkout-fixture";
import { expectedOrder, signPurchase } from "./checkout.server";
import {
  prepareCheckout,
  submitCheckout,
  finalizeCheckout,
  walletStatus,
} from "./checkout.functions";
const state = vi.hoisted(() => ({
  context: {} as unknown,
  config: {} as unknown,
  c: {} as unknown,
  d: {} as unknown,
  db: vi.fn(),
  rpc: vi.fn(),
  getUser: vi.fn(),
  send: vi.fn(),
  getHeight: vi.fn(),
  verify: vi.fn(),
  configRead: vi.fn(),
}));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let validator: (v: unknown) => unknown = (v) => v;
    const chain = {
      middleware: () => chain,
      validator: (v: typeof validator) => {
        validator = v;
        return chain;
      },
      handler: (h: (arg: unknown) => unknown) => async (arg?: { data: unknown }) =>
        h({ data: validator(arg?.data), context: state.context }),
    };
    return chain;
  },
}));
vi.mock("@tanstack/react-start/server", () => ({
  getRequest: () =>
    new Request("https://thesis.example", { headers: { authorization: "Bearer verified-token" } }),
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { rpc: state.rpc } }));
vi.mock("./checkout.server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./checkout.server")>()),
  checkoutConfig: () => state.configRead(),
  commerceDb: state.db,
  deploymentFromChain: async () => state.d,
}));
vi.mock("./solana-escrow-verifier.server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./solana-escrow-verifier.server")>()),
  configuredReceiptRpc: () => ({}),
  verifySolanaReceipt: state.verify,
}));
let f: ReturnType<typeof checkoutFixture>, raw: string, signature: string;
beforeEach(() => {
  vi.resetAllMocks();
  f = checkoutFixture();
  const expected = expectedOrder(f.c, f.d, f.key),
    blockhash = Keypair.generate().publicKey.toBase58(),
    auth = signPurchase(expected, f.d, f.quote, blockhash, 123);
  f.c.order = { expected, order_digest: "a".repeat(64) };
  f.c.blockhashes = [blockhash];
  f.c.authorizations = [
    { blockhash, last_valid_height: 123, signed_transaction: auth.signed_transaction },
  ];
  auth.tx.partialSign(f.buyer);
  raw = auth.tx.serialize().toString("base64");
  signature = bs58.encode(auth.tx.signature!);
  state.c = f.c;
  state.d = f.d;
  state.context = {
    userId: f.buyerId,
    claims: { session_id: f.sessionId },
    supabase: { auth: { getUser: state.getUser } },
  };
  state.getUser.mockResolvedValue({ data: { user: { id: f.buyerId } }, error: null });
  state.config = {
    deploymentId: f.d.id,
    genesis: f.d.genesisHash,
    rpc: { sendRawTransaction: state.send, getBlockHeight: state.getHeight },
    quote: f.quote,
    commitmentKey: f.key,
  };
  state.configRead.mockReturnValue(state.config);
  state.getHeight.mockResolvedValue(100);
  state.send.mockResolvedValue(signature);
  state.db.mockImplementation(async (name) => (name === "checkout_context" ? state.c : undefined));
  process.env["THESIS_SOLANA_RPC_URL"] = "https://rpc.example";
});
it("does not create intents while checkout is disabled", async () => {
  state.configRead.mockImplementation(() => {
    throw new Error("not enabled");
  });
  await expect(
    prepareCheckout({ data: { offerId: f.c.intent.offer_id, requestId: f.c.intent.id } }),
  ).rejects.toThrow(/not enabled/);
  expect(state.rpc).not.toHaveBeenCalled();
  expect(state.db).not.toHaveBeenCalled();
});
it("rejects browser-supplied destinations and prices before privileged work", async () => {
  await expect(
    prepareCheckout({
      data: {
        offerId: f.c.intent.offer_id,
        requestId: f.c.intent.id,
        payer: "attacker",
        grossAtomic: "1",
      } as never,
    }),
  ).rejects.toThrow();
  expect(state.rpc).not.toHaveBeenCalled();
  expect(state.getUser).not.toHaveBeenCalled();
});
it("persists the validated signed submission before broadcasting", async () => {
  await expect(
    submitCheckout({ data: { intentId: f.c.intent.id, transaction: raw } }),
  ).resolves.toEqual({ signature });
  const save = state.db.mock.calls.find(([name]) => name === "save_checkout_submission");
  expect(save?.[1]).toEqual(
    expect.objectContaining({
      _user_id: f.buyerId,
      _session_id: f.sessionId,
      _signature: signature,
      _transaction: raw,
    }),
  );
  expect(state.db.mock.invocationCallOrder[1]).toBeLessThan(
    state.send.mock.invocationCallOrder[0]!,
  );
});
it("does not broadcast a mutated or incompletely signed transaction", async () => {
  await expect(
    submitCheckout({
      data: { intentId: f.c.intent.id, transaction: f.c.authorizations[0]!.signed_transaction },
    }),
  ).rejects.toThrow(/differs/);
  expect(state.send).not.toHaveBeenCalled();
  expect(state.db.mock.calls.some(([name]) => name === "save_checkout_submission")).toBe(false);
});
it("refuses an ended/invalid user session before reading financial rows", async () => {
  state.getUser.mockResolvedValue({ data: { user: null }, error: null });
  await expect(finalizeCheckout({ data: { intentId: f.c.intent.id, signature } })).rejects.toThrow(
    /Sign in again/,
  );
  expect(state.db).not.toHaveBeenCalled();
  expect(state.verify).not.toHaveBeenCalled();
});
it("never ingests a failed or nonfinal receipt", async () => {
  state.verify.mockRejectedValue(new Error("not finalized"));
  await expect(finalizeCheckout({ data: { intentId: f.c.intent.id, signature } })).rejects.toThrow(
    /not finalized/,
  );
  expect(state.db.mock.calls.map(([name]) => name)).toEqual([
    "checkout_context",
    "begin_checkout_check",
  ]);
});
it("passes only verifier-produced canonical evidence to atomic settlement", async () => {
  const receipt = "11111111-1111-4111-8111-111111111111";
  state.verify.mockResolvedValue({
    canonicalEvidence: "verified canonical evidence",
    settlement: { _buyer_id: "ignored" },
  });
  state.db.mockImplementation(async (name) =>
    name === "checkout_context" ? state.c : name === "settle_checkout" ? receipt : undefined,
  );
  state.configRead.mockImplementation(() => {
    throw new Error("new signing disabled");
  });
  expect(await finalizeCheckout({ data: { intentId: f.c.intent.id, signature } })).toEqual({
    receiptId: receipt,
  });
  expect(state.verify).toHaveBeenCalledWith(
    {},
    f.d,
    expect.objectContaining({ authorizedBlockhashes: f.c.blockhashes }),
    signature,
  );
  expect(state.db).toHaveBeenLastCalledWith("settle_checkout", {
    _intent_id: f.c.intent.id,
    _user_id: f.buyerId,
    _session_id: f.sessionId,
    _evidence: "verified canonical evidence",
  });
});

it("reports disabled verification before consulting financial sessions or rows", async () => {
  vi.stubEnv("THESIS_WALLET_ORIGIN", "");
  vi.stubEnv("THESIS_SOLANA_GENESIS_HASH", "");
  try {
    state.context = {
      userId: f.buyerId,
      claims: {},
      supabase: { auth: { getUser: state.getUser } },
    };
    await expect(walletStatus()).resolves.toEqual({
      configured: false,
      genesisHash: null,
      wallet: null,
      recentProof: false,
    });
    expect(state.getUser).not.toHaveBeenCalled();
    expect(state.db).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllEnvs();
  }
});
it("keeps strict financial session verification once wallet proof is configured", async () => {
  vi.stubEnv("THESIS_WALLET_ORIGIN", "https://thesis.example");
  vi.stubEnv("THESIS_SOLANA_GENESIS_HASH", f.d.genesisHash);
  try {
    state.context = {
      userId: f.buyerId,
      claims: { session_id: "invalid" },
      supabase: { auth: { getUser: state.getUser } },
    };
    await expect(walletStatus()).rejects.toThrow();
    expect(state.getUser).toHaveBeenCalled();
    expect(state.db).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllEnvs();
  }
});
