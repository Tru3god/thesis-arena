import { z } from "zod";
import type { TokenIdentity } from "./market-input";

export async function searchTokenDirectory(
  input: string,
  catalog: () => Promise<TokenIdentity[]>,
  onchainSearch: (query: string) => Promise<(TokenIdentity & { source?: string })[]>,
) {
  const query = z.string().trim().min(2).max(60).parse(input).toLowerCase();
  let directory: TokenIdentity[];
  try {
    directory = await catalog();
  } catch {
    try {
      // Preserve the caller's case: Solana contract addresses are case-sensitive.
      const tokens = await onchainSearch(input.trim());
      return {
        tokens: tokens.slice(0, 20),
        hasMore: tokens.length >= 20,
        source: tokens[0]?.source ?? "CoinGecko",
      };
    } catch {
      throw new Error("Token search is temporarily unavailable from both providers. Please retry.");
    }
  }
  const matches = directory.filter((token) =>
    [token.id, token.symbol, token.name].some((field) => field.toLowerCase().includes(query)),
  );
  matches.sort(
    (a, b) =>
      Number(b.symbol.toLowerCase() === query || b.name.toLowerCase() === query) -
        Number(a.symbol.toLowerCase() === query || a.name.toLowerCase() === query) ||
      a.name.localeCompare(b.name) ||
      a.id.localeCompare(b.id),
  );
  return {
    tokens: matches.slice(0, 20),
    hasMore: matches.length > 20,
    source:
      matches.length > 0 && matches.every((a) => a.directorySource === "CoinMarketCap")
        ? ("CoinMarketCap" as const)
        : ("CoinGecko" as const),
  };
}
