import { chartIdentity } from "./chart-identities";
import { resolveToken } from "./market-input";
import type { TokenIdentity, TokenQuote } from "./market-input";
/** Quote failure must not gate independent chart providers. */
export async function readTokenDetail(
  api: {
    catalog: () => Promise<TokenIdentity[]>;
    quotes: (ids: string[]) => Promise<TokenQuote[]>;
  },
  id: string,
) {
  let token: TokenIdentity | undefined;
  try {
    token = (await api.catalog()).find((item) => item.id === id);
  } catch {
    const known = chartIdentity(id);
    if (known) token = { id: known.id, name: known.name, symbol: known.symbol };
    else throw new Error("Token directory is temporarily unavailable. Please retry.");
  }
  if (!token) return null;
  try {
    return { token, quote: (await api.quotes([id]))[0] ?? null, quoteError: null };
  } catch {
    return {
      token,
      quote: null,
      quoteError: "Live quote is unavailable. Price history can still use backup providers.",
    };
  }
}

export async function readThesisPrices(
  api: {
    catalog: () => Promise<TokenIdentity[]>;
    quotes: (ids: string[]) => Promise<TokenQuote[]>;
  },
  row: { asset: string; ticker: string; market_token_id: string | null },
) {
  let catalog: TokenIdentity[];
  try {
    catalog = await api.catalog();
  } catch {
    const known = row.market_token_id ? chartIdentity(row.market_token_id) : undefined;
    if (!known) throw new Error("Token directory is temporarily unavailable. Please retry.");
    catalog = [{ id: known.id, name: known.name, symbol: known.symbol }];
  }
  const token = resolveToken(catalog, row.asset, row.ticker, row.market_token_id);
  if (!token) return { token: null, quote: null };
  try {
    return { token, quote: (await api.quotes([token.id]))[0] ?? null };
  } catch {
    return { token, quote: null };
  }
}
