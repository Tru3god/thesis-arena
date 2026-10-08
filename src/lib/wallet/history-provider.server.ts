import { isAddress } from "viem";
import { historyApiKey } from "./history-env.server";
import { WalletFault } from "./errors";
import { NETWORKS, type Network } from "./networks";

export type IndexedTransaction = {
  hash: string;
  isError?: string;
  confirmations: string;
  timeStamp: string;
  from: string;
  contractAddress?: string;
};
type Action = "txlist" | "tokentx";

// Return only fixed messages. Provider responses can contain credentials or URLs.
function providerError(provider: string, reason: unknown): WalletFault {
  const text = typeof reason === "string" ? reason.toLowerCase() : "";
  if (text.includes("invalid api key"))
    return new WalletFault(
      `${provider} rejected the history API key. Check the server configuration.`,
    );
  if (text.includes("free api access") || text.includes("upgrade your api plan"))
    return new WalletFault(`${provider} history is not included in your plan for this network.`);
  if (text.includes("rate limit") || text.includes("free api limit"))
    return new WalletFault(`${provider} history rate limit reached. Please try again shortly.`);
  return new WalletFault(
    `${provider} transaction history is temporarily unavailable. Please try again shortly.`,
  );
}

async function requestRows(url: URL, provider: string): Promise<IndexedTransaction[]> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
    if (response.status === 429) throw providerError(provider, "rate limit");
    if (!response.ok) throw providerError(provider, undefined);
    const data = (await response.json()) as {
      status?: unknown;
      message?: unknown;
      result?: unknown;
    };
    if (
      data.status === "0" &&
      data.message === "No transactions found" &&
      Array.isArray(data.result) &&
      data.result.length === 0
    )
      return [];
    if (data.status !== "1" || !Array.isArray(data.result))
      throw providerError(provider, data.result);
    const rows = data.result.slice(0, 30);
    if (
      !rows.every((row: unknown) => {
        if (!row || typeof row !== "object") return false;
        const r = row as Partial<IndexedTransaction>;
        return (
          typeof r.hash === "string" &&
          /^0x[0-9a-f]{64}$/i.test(r.hash) &&
          typeof r.from === "string" &&
          isAddress(r.from) &&
          typeof r.confirmations === "string" &&
          /^\d+$/.test(r.confirmations) &&
          typeof r.timeStamp === "string" &&
          /^\d+$/.test(r.timeStamp) &&
          (r.isError === undefined || r.isError === "0" || r.isError === "1") &&
          (r.contractAddress === undefined ||
            r.contractAddress === "" ||
            (typeof r.contractAddress === "string" && isAddress(r.contractAddress)))
        );
      })
    )
      throw providerError(provider, undefined);
    return rows.map((r: IndexedTransaction) => ({
      hash: r.hash,
      from: r.from,
      confirmations: r.confirmations,
      timeStamp: r.timeStamp,
      ...(r.isError !== undefined ? { isError: r.isError } : {}),
      ...(r.contractAddress !== undefined ? { contractAddress: r.contractAddress } : {}),
    }));
  } catch (error) {
    if (error instanceof WalletFault) throw error;
    throw providerError(provider, undefined);
  }
}

export async function indexedTransactions(
  network: Exclude<Network, "solana">,
  owner: string,
  action: Action,
): Promise<IndexedTransaction[]> {
  if (!isAddress(owner)) throw new WalletFault("Invalid wallet address.");
  const key = historyApiKey();
  let primaryError: WalletFault | undefined;
  if (key) {
    const url = new URL("https://api.etherscan.io/v2/api");
    Object.entries({
      chainid: String(NETWORKS[network].chainId),
      module: "account",
      action,
      address: owner,
      page: "1",
      offset: "30",
      sort: "desc",
      apikey: key,
    }).forEach(([name, value]) => url.searchParams.set(name, value));
    try {
      return await requestRows(url, "Etherscan");
    } catch (error) {
      primaryError = error as WalletFault;
    }
  }
  if (network === "base") {
    // Fixed mainnet endpoint: no credentials, arbitrary hosts, or primary key forwarded.
    const url = new URL("https://base.blockscout.com/api");
    Object.entries({
      module: "account",
      action,
      address: owner,
      page: "1",
      offset: "30",
      sort: "desc",
    }).forEach(([name, value]) => url.searchParams.set(name, value));
    try {
      return await requestRows(url, "Blockscout");
    } catch (error) {
      const fallbackError = error as WalletFault;
      throw new WalletFault(
        primaryError ? `${primaryError.message} ${fallbackError.message}` : fallbackError.message,
      );
    }
  }
  throw (
    primaryError ??
    new WalletFault(
      "EVM history provider is not configured. Submitted transactions still update here.",
    )
  );
}
