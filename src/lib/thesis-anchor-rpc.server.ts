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
      const r = await fetcher(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        redirect: "error",
        signal: AbortSignal.timeout(15000),
      });
      if (!r.ok) throw new Error();
      const body = (await r.json()) as { error?: unknown; result?: unknown };
      if (body.error || !Object.hasOwn(body, "result") || body.result === undefined)
        throw new Error();
      return body.result;
    } catch {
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
