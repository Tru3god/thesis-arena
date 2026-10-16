// @vitest-environment node
import { devnetRpc } from "./rpc.server";
import { BOUNTY_GENESIS } from "./model";
const primary = "https://primary.invalid/?api-key=primary-secret",
  fallback = "https://fallback.invalid/?api-key=fallback-secret";
const json = (result: unknown) => new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }));
const method = (i: RequestInit | undefined) => JSON.parse(String(i?.body)).method;
it("checks devnet genesis before reads and follows no redirects", async () => {
  const f = vi.fn(async (_u: unknown, i?: RequestInit) =>
    json(method(i) === "getGenesisHash" ? BOUNTY_GENESIS : { value: 2 }),
  );
  expect(await devnetRpc(primary, f)("getBalance", ["wallet"])).toEqual({ value: 2 });
  expect(f.mock.calls.map((c) => method(c[1]))).toEqual(["getGenesisHash", "getBalance"]);
  expect(f.mock.calls.every((c) => c[1]?.redirect === "manual")).toBe(true);
});
it("recovers a temporary read failure without repeating a transaction", async () => {
  let read = 0;
  const f = vi.fn(async (_u: unknown, i?: RequestInit) =>
    method(i) === "getGenesisHash"
      ? json(BOUNTY_GENESIS)
      : ++read === 1
        ? new Response("busy", { status: 429 })
        : json({ value: 2 }),
  );
  expect(await devnetRpc(primary, f)("getBalance", [])).toEqual({ value: 2 });
  expect(read).toBe(2);
  expect(f.mock.calls.map((c) => method(c[1]))).not.toContain("sendTransaction");
});
it("fails over rejected public reads only after checking the fallback's genesis", async () => {
  const f = vi.fn(async (u: unknown, i?: RequestInit) =>
    u === primary
      ? new Response("private details", { status: 403 })
      : json(method(i) === "getGenesisHash" ? BOUNTY_GENESIS : { value: 2 }),
  );
  expect(await devnetRpc(primary, f, fallback)("getBalance", [])).toEqual({ value: 2 });
  expect(f.mock.calls.map((c) => [c[0], method(c[1])])).toEqual([
    [primary, "getGenesisHash"],
    [fallback, "getGenesisHash"],
    [fallback, "getBalance"],
  ]);
});
it("rejects a mainnet fallback before querying balances or broadcasting", async () => {
  const f = vi.fn(async (u: unknown) =>
    u === primary ? new Response("denied", { status: 403 }) : json("mainnet"),
  );
  await expect(devnetRpc(primary, f, fallback)("sendTransaction", ["saved-wire"])).rejects.toThrow(
    "not Solana devnet",
  );
  expect(f).toHaveBeenCalledTimes(2);
});
it("never automatically replays an ambiguous broadcast against either provider", async () => {
  const f = vi.fn(async (_u: unknown, i?: RequestInit) =>
    method(i) === "getGenesisHash" ? json(BOUNTY_GENESIS) : new Response("busy", { status: 503 }),
  );
  await expect(devnetRpc(primary, f, fallback)("sendTransaction", ["saved-wire"])).rejects.toThrow(
    "unavailable",
  );
  expect(f.mock.calls.filter((c) => method(c[1]) === "sendTransaction")).toHaveLength(1);
  expect(f.mock.calls.some((c) => c[0] === fallback)).toBe(false);
});
it("uses the already verified healthy read provider for a later explicit broadcast", async () => {
  const f = vi.fn(async (u: unknown, i?: RequestInit) =>
    u === primary
      ? new Response("busy", { status: 403 })
      : json(
          method(i) === "getGenesisHash"
            ? BOUNTY_GENESIS
            : method(i) === "sendTransaction"
              ? "signature"
              : { value: 2 },
        ),
  );
  const rpc = devnetRpc(primary, f, fallback);
  await rpc("getBalance", []);
  expect(await rpc("sendTransaction", ["saved-wire"])).toBe("signature");
  expect(f.mock.calls.filter((c) => method(c[1]) === "sendTransaction")).toEqual([
    [fallback, expect.anything()],
  ]);
});
it.each([401, 403, 429, 503])(
  "sanitizes HTTP %s errors without leaking endpoints or response bodies",
  async (status) => {
    const f = vi.fn(async () => new Response(primary + " provider secret details", { status }));
    try {
      await devnetRpc(primary, f)("getGenesisHash", []);
      throw Error("must fail");
    } catch (e) {
      const text = String(e);
      expect(text).toContain("Devnet RPC");
      expect(text).not.toContain("primary-secret");
      expect(text).not.toContain("provider secret details");
    }
  },
);
it("sanitizes thrown network and JSON RPC errors", async () => {
  const f = vi.fn(async () => {
    throw Error(primary);
  });
  await expect(devnetRpc(primary, f)("getGenesisHash", [])).rejects.toThrow(
    "Devnet RPC is unavailable",
  );
  const bad = vi.fn(
    async () => new Response(JSON.stringify({ error: { code: -32602, message: primary } })),
  );
  await expect(devnetRpc(primary, bad)("getGenesisHash", [])).rejects.toThrow(
    "could not complete verification",
  );
});
it("treats a missing result as an error but allows an explicit null pending receipt", async () => {
  const bad = vi.fn(async () => json(undefined));
  await expect(devnetRpc(primary, bad)("getGenesisHash", [])).rejects.toThrow("incomplete");
  const f = vi.fn(async (_u: unknown, i?: RequestInit) =>
    json(method(i) === "getGenesisHash" ? BOUNTY_GENESIS : null),
  );
  expect(await devnetRpc(primary, f)("getTransaction", [])).toBeNull();
});
it("refuses insecure configuration and unsupported RPC operations", async () => {
  expect(() => devnetRpc("http://provider.invalid")).toThrow("configuration");
  expect(() => devnetRpc(primary, fetch, "https://user:password@provider.invalid")).toThrow(
    "configuration",
  );
  const f = vi.fn();
  await expect(devnetRpc(primary, f)("requestAirdrop", [])).rejects.toThrow("Unsupported");
  expect(f).not.toHaveBeenCalled();
});
