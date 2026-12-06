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
    expect.any(URL),
    expect.objectContaining({ redirect: "error", method: "POST" }),
  );
});
