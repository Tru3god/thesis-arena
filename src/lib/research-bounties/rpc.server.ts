import { BOUNTY_GENESIS } from "./model";
import type { BountyRpc } from "./chain.server";
const reads = new Set([
  "getGenesisHash",
  "getAccountInfo",
  "getMultipleAccounts",
  "getTransaction",
  "getSignatureStatuses",
  "getLatestBlockhash",
  "getFeeForMessage",
  "getBalance",
  "getMinimumBalanceForRentExemption",
  "isBlockhashValid",
]);
export class RpcFailure extends Error {
  constructor(
    message: string,
    readonly retryable = false,
  ) {
    super(message);
  }
}
const unavailable = () =>
  new RpcFailure("Devnet RPC is unavailable. Check funding status before retrying.", true);
export function devnetRpc(
  endpoint: string,
  fetcher: typeof fetch = fetch,
  fallback?: string,
): BountyRpc {
  const endpoints = [...new Set([endpoint, ...(fallback ? [fallback] : [])])];
  for (const value of endpoints) {
    let u: URL;
    try {
      u = new URL(value);
    } catch {
      throw new RpcFailure("Devnet RPC configuration is invalid.");
    }
    if (u.protocol !== "https:" || u.username || u.password || u.hash)
      throw new RpcFailure("Devnet RPC configuration is invalid.");
  }
  const verified = new Set<string>();
  let preferred = 0;
  return async (method, params) => {
    const read = reads.has(method);
    if (!read && method !== "sendTransaction")
      throw new RpcFailure("Unsupported devnet RPC operation.");
    const deadline = Date.now() + 18000;
    const request = async (
      url: string,
      operation: string,
      args: unknown[],
      retry: boolean,
    ): Promise<unknown> => {
      for (let attempt = 0; attempt < (retry ? 2 : 1); attempt++) {
        try {
          if (Date.now() >= deadline) throw unavailable();
          let response: Response;
          try {
            response = await fetcher(url, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: operation, params: args }),
              redirect: "manual",
              signal: AbortSignal.timeout(Math.max(1, Math.min(5000, deadline - Date.now()))),
            });
          } catch {
            throw unavailable();
          }
          if (response.status === 429)
            throw new RpcFailure(
              "Devnet RPC is rate-limited. Retry shortly or use a dedicated devnet RPC endpoint.",
              true,
            );
          if (response.status === 401 || response.status === 403)
            throw new RpcFailure(
              "Devnet RPC access was rejected. Check the server's devnet RPC configuration.",
            );
          if (!response.ok)
            throw new RpcFailure(
              "Devnet RPC is unavailable. Check funding status before retrying.",
              response.status >= 500,
            );
          let body: unknown;
          try {
            body = await response.json();
          } catch {
            throw new RpcFailure(
              "Devnet RPC returned an incomplete response. Retry funding status.",
              true,
            );
          }
          if (!body || typeof body !== "object")
            throw new RpcFailure(
              "Devnet RPC returned an incomplete response. Retry funding status.",
              true,
            );
          const b = body as { error?: { code?: unknown }; result?: unknown };
          if (b.error)
            throw new RpcFailure(
              "Devnet RPC could not complete verification. Retry funding status or check your devnet RPC provider.",
              [-32005, -32016, -32004, -32603].includes(Number(b.error.code)),
            );
          if (!Object.hasOwn(b, "result") || b.result === undefined)
            throw new RpcFailure(
              "Devnet RPC returned an incomplete response. Retry funding status.",
              true,
            );
          return b.result;
        } catch (error) {
          const safe = error instanceof RpcFailure ? error : unavailable();
          if (!retry || !safe.retryable || attempt === 1 || Date.now() >= deadline) throw safe;
          await new Promise((resolve) => setTimeout(resolve, 150));
        }
      }
      throw unavailable();
    };
    let last: unknown = unavailable();
    for (let i = 0; i < endpoints.length; i++) {
      const index = (preferred + i) % endpoints.length,
        url = endpoints[index]!;
      try {
        if (!verified.has(url)) {
          if ((await request(url, "getGenesisHash", [], true)) !== BOUNTY_GENESIS)
            throw new RpcFailure("Configured RPC is not Solana devnet. Funding remains blocked.");
          verified.add(url);
        }
      } catch (e) {
        last = e;
        continue;
      }
      // A successful genesis check never authorizes a second broadcast after an ambiguous send.
      if (!read) return request(url, method, params, false);
      try {
        const result =
          method === "getGenesisHash" ? BOUNTY_GENESIS : await request(url, method, params, true);
        preferred = index;
        return result;
      } catch (e) {
        last = e;
      }
    }
    throw last instanceof RpcFailure ? last : unavailable();
  };
}
