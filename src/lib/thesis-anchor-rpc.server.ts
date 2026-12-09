import { z } from "zod";
import { getRequest } from "@tanstack/react-start/server";
import { WalletFault, walletResult } from "./wallet/errors";
import { memoCheckRpc } from "./wallet/memo-check.server";
import type { BountyRpc } from "./research-bounties/chain.server";
import type { AnchorCluster } from "./thesis-anchor";

function setting(name: string) {
  let bindings: Record<string, unknown> | undefined;
  try {
    const request = getRequest() as Request & {
      runtime?: { cloudflare?: { env?: Record<string, unknown> } };
    };
    bindings = request.runtime?.cloudflare?.env;
  } catch {
    /* Standalone tests have no request. */
  }
  const value = bindings?.[name];
  return (typeof value === "string" ? value.trim() : "") || process.env[name]?.trim();
}

// Reads only. Privy performs the single, author-approved broadcast in the browser.
export function anchorRpc(
  cluster: AnchorCluster,
  fetcher: typeof fetch = fetch,
  read = setting,
): BountyRpc {
  if (cluster === "devnet") return memoCheckRpc(fetcher, read);
  const endpoint = read("WALLET_SOLANA_RPC_URL");
  let url: URL;
  try {
    url = new URL(endpoint ?? "");
  } catch {
    throw new WalletFault("Configure the server's mainnet Solana RPC before anchoring.");
  }
  if (url.protocol !== "https:" || url.username || url.password || url.hash)
    throw new WalletFault("The mainnet Solana RPC configuration is invalid.");
  const fail = (message: string): never => {
    throw new WalletFault(message);
  };
  return async (method, params) => {
    if (
      ![
        "getGenesisHash",
        "getLatestBlockhash",
        "getFeeForMessage",
        "getBalance",
        "getSignatureStatuses",
        "getTransaction",
      ].includes(method)
    )
      throw new WalletFault("Unsupported proof RPC operation.");
    try {
      const r = await fetcher(url.href, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        // Our 2026-12-01 Worker does not enable fetch_redirect_error. Manual mode
        // never follows a redirect; non-2xx responses are rejected below.
        redirect: "manual",
        signal: AbortSignal.timeout(15000),
      });
      if (r.status >= 300 && r.status < 400)
        fail(
          "Mainnet proof RPC returned a redirect. Configure the provider's direct HTTPS RPC endpoint.",
        );
      if (r.status === 401 || r.status === 403)
        fail(
          `Mainnet proof RPC access was rejected (HTTP ${r.status}). Check the complete RPC URL, API key and provider access restrictions.`,
        );
      if (r.status === 429)
        fail(
          "Mainnet proof RPC is rate-limited (HTTP 429). Check your provider's credits and request limits, then retry.",
        );
      if (!r.ok)
        fail(
          `Mainnet proof RPC returned HTTP ${r.status}. Retry checking an existing receipt before signing again.`,
        );
      let body: unknown;
      try {
        body = await r.json();
      } catch {
        fail("Mainnet proof RPC returned invalid JSON. Check the provider endpoint.");
      }
      if (!body || typeof body !== "object" || Array.isArray(body))
        fail("Mainnet proof RPC returned an invalid response. Check the provider endpoint.");
      const response = body as { error?: { code?: unknown }; result?: unknown };
      if (response.error) {
        if (response.error.code === -32601)
          fail(
            `Mainnet proof RPC does not support ${method}. Use a full Solana mainnet RPC endpoint.`,
          );
        if (response.error.code === -32602)
          fail(
            `Mainnet proof RPC rejected the parameters for ${method}. Report this request error before signing again.`,
          );
        fail(
          `Mainnet proof RPC could not complete ${method}. Check your provider's status and access settings.`,
        );
      }
      if (!Object.hasOwn(response, "result") || response.result === undefined)
        fail("Mainnet proof RPC returned no result. Check the provider endpoint.");
      return response.result;
    } catch (error) {
      if (error instanceof WalletFault) throw error;
      throw new WalletFault(
        "Mainnet proof RPC is unavailable. Retry checking the same receipt before signing again.",
      );
    }
  };
}

export async function anchorResult<T>(action: () => Promise<T>) {
  return walletResult(async () => {
    try {
      return await action();
    } catch (e) {
      if (e instanceof WalletFault) throw e;
      if (e instanceof z.ZodError)
        throw new WalletFault("Proof verification received an invalid response. Please retry.");
      throw new WalletFault(
        "Proof request could not complete. Your publication remains saved; check an existing receipt before signing again.",
      );
    }
  });
}
