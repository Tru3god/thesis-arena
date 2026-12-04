/** Shared by the publication server and Edge worker. Fixed hosts, no fallback oracle. */
export type CgConfig = { proKey?: string | undefined; demoKey?: string | undefined };
export type CgReference = { provider: "coingecko"; version: 1 } & (
  | { kind: "coin"; coinId: string }
  | { kind: "pool"; network: string; token: string; pool: string; side: "base" | "quote" }
);
export type CgCandle = [number, number, number, number, number]; // close seconds, O,H,L,C
const networks: Record<string, string> = {
  solana: "solana",
  ethereum: "eth",
  base: "base",
  bsc: "bsc",
  arbitrum: "arbitrum",
  polygon: "polygon_pos",
};
const address = (network: string, value: unknown): value is string =>
  typeof value === "string" &&
  (network === "solana" ? /^[1-9A-HJ-NP-Za-km-z]{32,44}$/ : /^0x[0-9a-fA-F]{40}$/).test(value);
const same = (network: string, a: unknown, b: string) =>
  typeof a === "string" && (network === "solana" ? a === b : a.toLowerCase() === b.toLowerCase());
export function parseCgReference(value: unknown): CgReference {
  const r = value as CgReference;
  if (!r || r.provider !== "coingecko" || r.version !== 1)
    throw new Error("Invalid CoinGecko reference");
  if (
    r.kind === "coin" &&
    typeof r.coinId === "string" &&
    /^[a-z0-9][a-z0-9-]{0,99}$/.test(r.coinId) &&
    !r.coinId.startsWith("cmc-")
  )
    return r;
  if (
    r.kind === "pool" &&
    Object.hasOwn(networks, r.network) &&
    address(r.network, r.token) &&
    address(r.network, r.pool) &&
    ["base", "quote"].includes(r.side)
  )
    return r;
  throw new Error("Invalid CoinGecko reference");
}
function api(config: CgConfig, coin = false) {
  if (coin && !config.proKey)
    throw new Error("CoinGecko Pro access is required for fixed hourly coin verification");
  if (!config.proKey && !config.demoKey)
    throw new Error("CoinGecko verification is not configured");
  return config.proKey
    ? "https://pro-api.coingecko.com/api/v3"
    : "https://api.coingecko.com/api/v3";
}
async function read(url: string, config: CgConfig, fetcher: typeof fetch): Promise<unknown> {
  try {
    const response = await fetcher(url, {
      redirect: "error",
      signal: AbortSignal.timeout(8000),
      headers: config.proKey
        ? { "x-cg-pro-api-key": config.proKey }
        : { "x-cg-demo-api-key": config.demoKey! },
    });
    if (response.ok) return await response.json();
  } catch {
    /* Do not expose upstream bodies or credentials. */
  }
  throw new Error("CoinGecko verification unavailable; retry later");
}
const object = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;
type PoolData = {
  id: string;
  attributes: { address: string; reserve_in_usd: string | number | null };
  relationships: { base_token: { data: { id: string } }; quote_token: { data: { id: string } } };
};
function parsePool(value: unknown): PoolData | null {
  if (
    !object(value) ||
    typeof value["id"] !== "string" ||
    !object(value["attributes"]) ||
    !object(value["relationships"])
  )
    return null;
  const attr = value["attributes"],
    relations = value["relationships"];
  const base = relations["base_token"],
    quote = relations["quote_token"];
  if (
    typeof attr["address"] !== "string" ||
    !object(base) ||
    !object(quote) ||
    !object(base["data"]) ||
    !object(quote["data"]) ||
    typeof base["data"]["id"] !== "string" ||
    typeof quote["data"]["id"] !== "string"
  )
    return null;
  const reserve = attr["reserve_in_usd"];
  if (reserve !== null && typeof reserve !== "string" && typeof reserve !== "number") return null;
  return {
    id: value["id"],
    attributes: { address: attr["address"], reserve_in_usd: reserve },
    relationships: {
      base_token: { data: { id: base["data"]["id"] } },
      quote_token: { data: { id: quote["data"]["id"] } },
    },
  };
}
function sideFor(pool: PoolData, network: string, token: string): "base" | "quote" | null {
  const id = `${networks[network]}_${token}`;
  return same(network, pool?.relationships?.base_token?.data?.id, id)
    ? "base"
    : same(network, pool?.relationships?.quote_token?.data?.id, id)
      ? "quote"
      : null;
}
export async function prepareCgReference(
  identity: {
    coinId?: string | undefined;
    network?: string | undefined;
    token?: string | undefined;
  },
  config: CgConfig,
  fetcher: typeof fetch = fetch,
): Promise<CgReference> {
  if (identity.coinId) {
    const ref = parseCgReference({
      provider: "coingecko",
      version: 1,
      kind: "coin",
      coinId: identity.coinId,
    });
    api(config, true);
    return ref;
  }
  const { network, token } = identity;
  if (!network || !Object.hasOwn(networks, network) || !address(network, token))
    throw new Error("Select a CoinGecko token identity");
  const base = api(config);
  const result = await read(
    `${base}/onchain/networks/${networks[network]}/tokens/${token}/pools`,
    config,
    fetcher,
  );
  const entries = object(result) ? result["data"] : null;
  if (!Array.isArray(entries) || entries.length > 100) throw new Error("Invalid pool response");
  const pools = entries
    .map(parsePool)
    .filter((p): p is PoolData => p !== null)
    .filter(
      (p) =>
        address(network, p?.attributes?.address) &&
        same(network, p.id, `${networks[network]}_${p.attributes.address}`) &&
        sideFor(p, network, token) &&
        Number.isFinite(Number(p.attributes.reserve_in_usd)) &&
        Number(p.attributes.reserve_in_usd) > 0,
    )
    .sort(
      (a, b) =>
        Number(b.attributes.reserve_in_usd) - Number(a.attributes.reserve_in_usd) ||
        a.attributes.address.localeCompare(b.attributes.address),
    );
  const p = pools[0];
  if (!p) throw new Error("No matching pool is available for CoinGecko verification");
  return parseCgReference({
    provider: "coingecko",
    version: 1,
    kind: "pool",
    network,
    token,
    pool: network === "solana" ? p.attributes.address : p.attributes.address.toLowerCase(),
    side: sideFor(p, network, token),
  });
}
export function cgEvidenceUrl(ref: CgReference, start: number, end: number, config: CgConfig) {
  const base = api(config, ref.kind === "coin");
  return ref.kind === "coin"
    ? `${base}/coins/${ref.coinId}/ohlc/range?vs_currency=usd&from=${start}&to=${end}&interval=hourly`
    : `${base}/onchain/networks/${networks[ref.network]}/pools/${ref.pool}/ohlcv/hour?aggregate=1&limit=300&currency=usd&token=${ref.side}&before_timestamp=${end - 1}&include_empty_intervals=false`;
}
export async function readCgCandles(
  value: unknown,
  start: number,
  end: number,
  config: CgConfig,
  fetcher: typeof fetch = fetch,
): Promise<{ candles: CgCandle[]; source: string; reference: CgReference }> {
  const ref = parseCgReference(value);
  if (
    ![start, end].every(Number.isSafeInteger) ||
    start % 3600 ||
    end % 3600 ||
    end <= start ||
    end - start > 299 * 3600
  )
    throw new Error("Invalid hourly verification window");
  if (ref.kind === "pool") {
    const response = await read(
      `${api(config)}/onchain/networks/${networks[ref.network]}/pools/${ref.pool}`,
      config,
      fetcher,
    );
    const pool = parsePool(object(response) ? response["data"] : null);
    if (
      !pool ||
      !same(ref.network, pool.attributes.address, ref.pool) ||
      !same(ref.network, pool.id, `${networks[ref.network]}_${ref.pool}`) ||
      sideFor(pool, ref.network, ref.token) !== ref.side
    )
      throw new Error("Pinned pool no longer matches the original token");
  }
  const source = cgEvidenceUrl(ref, start, end, config);
  const raw = await read(source, config, fetcher);
  const meta = object(raw) ? raw["meta"] : null;
  const selectedMeta = ref.kind === "pool" && object(meta) ? meta[ref.side] : null;
  if (
    ref.kind === "pool" &&
    (!object(selectedMeta) || !same(ref.network, selectedMeta["address"], ref.token))
  )
    throw new Error("CoinGecko returned a different historical token");
  const data = object(raw) ? raw["data"] : null;
  const attributes = object(data) ? data["attributes"] : null;
  const rows = ref.kind === "coin" ? raw : object(attributes) ? attributes["ohlcv_list"] : null;
  if (!Array.isArray(rows) || rows.length > 1000)
    throw new Error("Invalid CoinGecko candle response");
  const candles: CgCandle[] = [];
  const seen = new Set<number>();
  for (const row of rows) {
    if (
      !Array.isArray(row) ||
      row.length !== (ref.kind === "coin" ? 5 : 6) ||
      row.some((x) => typeof x !== "number" || !Number.isFinite(x))
    )
      throw new Error("Malformed CoinGecko candle");
    const closeAt = ref.kind === "coin" ? row[0] / 1000 : row[0] + 3600;
    if (!Number.isSafeInteger(closeAt) || closeAt % 3600)
      throw new Error("Unaligned CoinGecko candle");
    if (closeAt <= start || closeAt > end) continue;
    const [, open, high, low, close] = row;
    if (
      Math.min(open, high, low, close) <= 0 ||
      low > high ||
      open < low ||
      open > high ||
      close < low ||
      close > high ||
      (ref.kind === "pool" && row[5] <= 0) ||
      seen.has(closeAt)
    )
      throw new Error("Inconsistent, duplicate or empty CoinGecko candle");
    seen.add(closeAt);
    candles.push([closeAt, open, high, low, close]);
  }
  return { candles: candles.sort((a, b) => a[0] - b[0]), source, reference: ref };
}
