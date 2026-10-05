// @vitest-environment node
import { generateKeyPairSync, sign } from "node:crypto";
import bs58 from "bs58";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { beginWalletVerification, confirmWalletVerification } from "./wallet.functions";
import { walletMessage } from "./wallet-proof.server";
const state = vi.hoisted(() => ({ rpc: vi.fn(), getUser: vi.fn(), context: {} as unknown }));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let validate: (value: unknown) => unknown = (v) => v;
    const chain = {
      validator: (v: typeof validate) => {
        validate = v;
        return chain;
      },
      middleware: () => chain,
      handler: (h: (args: unknown) => unknown) => async (arg: { data: unknown }) =>
        h({ data: validate(arg.data), context: state.context }),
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
const userId = "11111111-1111-4111-8111-111111111111";
const sessionId = "22222222-2222-4222-8222-222222222222";
function fixture() {
  const pair = generateKeyPairSync("ed25519");
  const wallet = bs58.encode(pair.publicKey.export({ type: "spki", format: "der" }).subarray(-32));
  const created = Math.floor(Date.now() / 1000) * 1000;
  const c = {
    id: "33333333-3333-4333-8333-333333333333",
    user_id: userId,
    session_id: sessionId,
    network: "solana",
    chain_reference: bs58.encode(Buffer.alloc(32, 3)),
    origin: "https://thesis.example",
    wallet,
    nonce: "a".repeat(64),
    message: "",
    created_at: new Date(created).toISOString(),
    expires_at: new Date(created + 300000).toISOString(),
  };
  c.message = walletMessage(c);
  return { c, signature: bs58.encode(sign(null, Buffer.from(c.message), pair.privateKey)) };
}
beforeEach(() => {
  state.rpc.mockReset();
  state.getUser.mockReset();
  state.context = {
    userId,
    claims: { session_id: sessionId },
    supabase: { auth: { getUser: state.getUser } },
  };
  state.getUser.mockResolvedValue({ data: { user: { id: userId } }, error: null });
  vi.stubEnv("THESIS_WALLET_ORIGIN", "https://thesis.example");
  vi.stubEnv("THESIS_SOLANA_GENESIS_HASH", bs58.encode(Buffer.alloc(32, 3)));
});
afterEach(() => vi.unstubAllEnvs());
it("derives identity from verified auth and returns only the challenge display fields", async () => {
  const f = fixture();
  state.rpc.mockResolvedValue({ data: [f.c], error: null });
  const result = await beginWalletVerification({ data: { wallet: f.c.wallet } });
  expect(state.getUser).toHaveBeenCalledWith("verified-token");
  expect(state.rpc).toHaveBeenCalledWith(
    "begin_wallet_challenge",
    expect.objectContaining({
      _user_id: userId,
      _session_id: sessionId,
      _origin: f.c.origin,
      _chain: f.c.chain_reference,
      _wallet: f.c.wallet,
      _nonce: expect.stringMatching(/^[a-f0-9]{64}$/),
    }),
  );
  expect(result).toEqual({
    id: f.c.id,
    message: f.c.message,
    wallet: f.c.wallet,
    expiresAt: f.c.expires_at,
  });
});
it("rejects browser-supplied author identities before calling the database", async () => {
  await expect(
    beginWalletVerification({
      data: { wallet: fixture().c.wallet, userId: "another-user" } as never,
    }),
  ).rejects.toThrow();
  expect(state.rpc).not.toHaveBeenCalled();
});
it.each([null, { id: "someone-else" }, { id: userId, is_anonymous: true }])(
  "rejects invalid or anonymous auth before privileged RPCs",
  async (user) => {
    state.getUser.mockResolvedValue({ data: { user }, error: null });
    await expect(beginWalletVerification({ data: { wallet: fixture().c.wallet } })).rejects.toThrow(
      /Sign in again/,
    );
    expect(state.rpc).not.toHaveBeenCalled();
  },
);
it("verifies a real signature before consuming its challenge and never settles payments", async () => {
  const f = fixture();
  state.rpc
    .mockResolvedValueOnce({ data: [f.c], error: null })
    .mockResolvedValueOnce({ data: "binding-id", error: null });
  expect(
    await confirmWalletVerification({ data: { challengeId: f.c.id, signature: f.signature } }),
  ).toEqual({ verified: true, wallet: f.c.wallet });
  expect(state.rpc.mock.calls.map(([name]) => name)).toEqual([
    "read_wallet_challenge",
    "confirm_wallet_challenge",
  ]);
  expect(state.rpc.mock.calls[1]![1]).toEqual({
    _id: f.c.id,
    _user_id: userId,
    _session_id: sessionId,
    _signature_digest: expect.stringMatching(/^[a-f0-9]{64}$/),
  });
});
it("never consumes a forged signature", async () => {
  const f = fixture();
  state.rpc.mockResolvedValue({ data: [f.c], error: null });
  await expect(
    confirmWalletVerification({
      data: { challengeId: f.c.id, signature: bs58.encode(Buffer.alloc(64)) },
    }),
  ).rejects.toThrow(/signature/);
  expect(state.rpc).toHaveBeenCalledTimes(1);
});
it("handles expired/consumed challenges and a consumption race without reporting success", async () => {
  const f = fixture();
  state.rpc.mockResolvedValue({ data: [], error: null });
  await expect(
    confirmWalletVerification({ data: { challengeId: f.c.id, signature: f.signature } }),
  ).rejects.toThrow(/expired/);
  state.rpc
    .mockResolvedValueOnce({ data: [f.c], error: null })
    .mockResolvedValueOnce({ data: null, error: { message: "already consumed" } });
  await expect(
    confirmWalletVerification({ data: { challengeId: f.c.id, signature: f.signature } }),
  ).rejects.toThrow(/Could not verify/);
});
it("fails closed when the migration or backend configuration is missing", async () => {
  const f = fixture();
  state.rpc.mockResolvedValue({ data: null, error: { message: "missing RPC" } });
  await expect(beginWalletVerification({ data: { wallet: f.c.wallet } })).rejects.toThrow(
    /Could not create/,
  );
  state.rpc.mockClear();
  vi.stubEnv("THESIS_SOLANA_GENESIS_HASH", "");
  await expect(beginWalletVerification({ data: { wallet: f.c.wallet } })).rejects.toThrow(
    /not configured/,
  );
  expect(state.rpc).not.toHaveBeenCalled();
});
