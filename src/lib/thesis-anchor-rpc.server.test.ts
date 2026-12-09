// @vitest-environment node
import { expect, it, vi } from "vitest";
import { anchorRpc, anchorResult } from "./thesis-anchor-rpc.server";
it("requires a dedicated HTTPS mainnet endpoint and never exposes its credentials", async () => {
  expect(() => anchorRpc("mainnet", fetch, () => undefined)).toThrow("Configure");
  expect(() => anchorRpc("mainnet", fetch, () => "http://rpc.example")).toThrow("invalid");
  const fetcher = vi.fn(async () => {
    throw Error("https://rpc.example/PRIVATE_TOKEN response details");
  });
  const rpc = anchorRpc("mainnet", fetcher, () => "https://rpc.example/PRIVATE_TOKEN");
  const result = await anchorResult(() => rpc("getGenesisHash", []));
  expect(result).toEqual({
    ok: false,
    error: expect.stringContaining("Mainnet proof RPC is unavailable"),
  });
  expect(JSON.stringify(result)).not.toContain("PRIVATE_TOKEN");
  await expect(rpc("sendTransaction", [])).rejects.toThrow("Unsupported");
  expect(fetcher).toHaveBeenCalledOnce();
});
it("reads mainnet responses without broadcasting, following redirects or silently selecting devnet", async () => {
  const fetcher = vi.fn(async () => new Response(JSON.stringify({ result: { value: 5000 } })));
  const rpc = anchorRpc("mainnet", fetcher, () => "https://rpc.example");
  expect(await rpc("getFeeForMessage", ["message"])).toEqual({ value: 5000 });
  expect(fetcher).toHaveBeenCalledWith(
    "https://rpc.example/",
    expect.objectContaining({ redirect: "manual", method: "POST" }),
  );
});

it("works on the deployed Worker compatibility settings without following redirects", async () => {
  const read = (name: string) =>
    name === "WALLET_SOLANA_RPC_URL" ? "https://rpc.example/PRIVATE_TOKEN" : undefined;
  const edgeFetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
    // Cloudflare's pre-fetch_redirect_error compatibility behaviour.
    if (init?.redirect === "error") throw new TypeError("Unsupported redirect mode");
    expect(init?.redirect).toBe("manual");
    return new Response(JSON.stringify({ result: "mainnet-genesis" }));
  });
  expect(await anchorRpc("mainnet", edgeFetch, read)("getGenesisHash", [])).toBe("mainnet-genesis");
  expect(edgeFetch).toHaveBeenCalledOnce();
});
it.each([301, 302, 303, 307, 308])(
  "rejects HTTP %s without following or revealing a credential-bearing destination",
  async (status) => {
    const fetcher = vi.fn(
      async () =>
        new Response(null, {
          status,
          headers: { location: "https://elsewhere.example/PRIVATE_TOKEN" },
        }),
    );
    const result = await anchorResult(() =>
      anchorRpc(
        "mainnet",
        fetcher,
        () => "https://rpc.example/PRIVATE_TOKEN",
      )("getGenesisHash", []),
    );
    expect(result).toEqual({ ok: false, error: expect.stringContaining("redirect") });
    expect(JSON.stringify(result)).not.toContain("PRIVATE_TOKEN");
    expect(fetcher).toHaveBeenCalledOnce();
  },
);
it.each([401, 403, 429, 500])(
  "reports actionable HTTP %s without exposing response bodies or credentials",
  async (status) => {
    const fetcher = vi.fn(
      async () => new Response("PRIVATE_TOKEN secret upstream error", { status }),
    );
    const result = await anchorResult(() =>
      anchorRpc(
        "mainnet",
        fetcher,
        () => "https://rpc.example/PRIVATE_TOKEN",
      )("getGenesisHash", []),
    );
    expect(result).toEqual({ ok: false, error: expect.stringContaining(`HTTP ${status}`) });
    expect(JSON.stringify(result)).not.toContain("PRIVATE_TOKEN");
  },
);
it("distinguishes a rejected RPC method while suppressing raw provider messages", async () => {
  const fetcher = vi.fn(
    async () => new Response(JSON.stringify({ error: { code: -32601, message: "PRIVATE_TOKEN" } })),
  );
  const result = await anchorResult(() =>
    anchorRpc("mainnet", fetcher, () => "https://rpc.example")("getGenesisHash", []),
  );
  expect(result).toEqual({
    ok: false,
    error: expect.stringContaining("does not support getGenesisHash"),
  });
  expect(JSON.stringify(result)).not.toContain("PRIVATE_TOKEN");
});
