/** Analyst-only immutable price policy, shared by publication and settlement. */
export type CgConfig = { proKey?: string | undefined; demoKey?: string | undefined };
export const CG_CONFIRMATION_SECONDS = 48 * 3600;
export const CG_MAX_BATCH = 999;
type Policy = { provider: "coingecko"; version: 2; confirmationDelaySeconds: 172800 };
export type CgReference = Policy &
  (
    | { kind: "coin"; coinId: string; intervalSeconds: 3600 }
    | {
        kind: "pool";
        network: string;
        token: string;
        pool: string;
        side: "base" | "quote";
        intervalSeconds: 1;
      }
  );
export type CgCandle =
  [number, number, number, number, number] | [number, number, number, number, number, number];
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
  if (
    !r ||
    r.provider !== "coingecko" ||
    r.version !== 2 ||
    r.confirmationDelaySeconds !== CG_CONFIRMATION_SECONDS
  )
    throw new Error("Invalid CoinGecko Analyst reference");
  if (
    r.kind === "coin" &&
    r.intervalSeconds === 3600 &&
    typeof r.coinId === "string" &&
    /^[a-z0-9][a-z0-9-]{0,99}$/.test(r.coinId) &&
    !r.coinId.startsWith("cmc-")
  )
    return {
      provider: "coingecko",
      version: 2,
      confirmationDelaySeconds: 172800,
      kind: "coin",
      coinId: r.coinId,
      intervalSeconds: 3600,
    };
  if (
    r.kind === "pool" &&
    r.intervalSeconds === 1 &&
    Object.hasOwn(networks, r.network) &&
    address(r.network, r.token) &&
    address(r.network, r.pool) &&
    ["base", "quote"].includes(r.side)
  )
    return {
      provider: "coingecko",
      version: 2,
      confirmationDelaySeconds: 172800,
      kind: "pool",
      network: r.network,
      token: r.token,
      pool: r.pool,
      side: r.side,
      intervalSeconds: 1,
    };
  throw new Error("Invalid CoinGecko Analyst reference");
}
function api(config: CgConfig) {
  if (!config.proKey) throw new Error("CoinGecko Analyst verification is not configured");
  return "https://pro-api.coingecko.com/api/v3";
}
async function read(url: string, config: CgConfig, fetcher: typeof fetch): Promise<unknown> {
  api(config);
  const startedAt = Date.now();
  const signal = AbortSignal.timeout(8000);
  let status: number | null = null;
  let failure: "http_error" | "timeout" | "network_error" | "invalid_json" = "network_error";
  try {
    const response = await fetcher(url, {
      redirect: "error",
      signal,
      headers: { "x-cg-pro-api-key": config.proKey! },
    });
    status = response.status;
    failure = response.ok ? "invalid_json" : "http_error";
    if (response.ok) return await response.json();
  } catch (error) {
    if (
      signal.aborted ||
      (error instanceof Error && ["TimeoutError", "AbortError"].includes(error.name))
    )
      failure = "timeout";
  }
  // Allowlisted fields only: never log URLs, query parameters, headers, provider
  // bodies or exception messages (all can contain credentials/private identities).
  const path = new URL(url).pathname;
  const endpoint = /^\/api\/v3\/coins\/[^/]+\/ohlc\/range$/.test(path)
    ? "coin_ohlc_range"
    : /^\/api\/v3\/onchain\/networks\/[^/]+\/tokens\/[^/]+\/pools$/.test(path)
      ? "token_pools"
      : /^\/api\/v3\/onchain\/networks\/[^/]+\/pools\/[^/]+\/ohlcv\/second$/.test(path)
        ? "pool_second_ohlcv"
        : /^\/api\/v3\/onchain\/networks\/[^/]+\/pools\/[^/]+$/.test(path)
          ? "pool_identity"
          : "unknown";
  console.warn("coingecko_verification_failed", {
    provider: "coingecko",
    endpoint,
    status,
    failure,
    elapsedMs: Math.max(0, Date.now() - startedAt),
  });
  throw new Error("CoinGecko Analyst verification unavailable; retry later");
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
    pool?: string | undefined;
  },
  config: CgConfig,
  fetcher: typeof fetch = fetch,
): Promise<CgReference> {
  const base = api(config);
  if (identity.coinId)
    return parseCgReference({
      provider: "coingecko",
      version: 2,
      confirmationDelaySeconds: 172800,
      kind: "coin",
      coinId: identity.coinId,
      intervalSeconds: 3600,
    });
  const { network, token } = identity;
  if (
    !network ||
    !Object.hasOwn(networks, network) ||
    !address(network, token) ||
    (identity.pool && !address(network, identity.pool))
  )
    throw new Error("Select a CoinGecko token identity");
  const result = await read(
    identity.pool
      ? `${base}/onchain/networks/${networks[network]}/pools/${identity.pool}`
      : `${base}/onchain/networks/${networks[network]}/tokens/${token}/pools`,
    config,
    fetcher,
  );
  const data = object(result) ? result["data"] : null;
  const entries = identity.pool ? [data] : data;
  if (!Array.isArray(entries) || entries.length > 100) throw new Error("Invalid pool response");
  const pools = entries
    .map(parsePool)
    .filter((p): p is PoolData => p !== null)
    .filter(
      (p) =>
        address(network, p.attributes.address) &&
        same(network, p.id, `${networks[network]}_${p.attributes.address}`) &&
        sideFor(p, network, token) &&
        (!identity.pool || same(network, p.attributes.address, identity.pool)) &&
        Number.isFinite(Number(p.attributes.reserve_in_usd)) &&
        Number(p.attributes.reserve_in_usd) > 0,
    )
    .sort(
      (a, b) =>
        Number(b.attributes.reserve_in_usd) - Number(a.attributes.reserve_in_usd) ||
        a.attributes.address.localeCompare(b.attributes.address),
    );
  const pool = pools[0];
  if (!pool) throw new Error("No matching pool is available for CoinGecko verification");
  return parseCgReference({
    provider: "coingecko",
    version: 2,
    confirmationDelaySeconds: 172800,
    kind: "pool",
    network,
    token,
    pool: network === "solana" ? pool.attributes.address : pool.attributes.address.toLowerCase(),
    side: sideFor(pool, network, token),
    intervalSeconds: 1,
  });
}
export function cgBatchLimit(reference: CgReference) {
  return reference.kind === "coin" ? 744 : CG_MAX_BATCH;
}
export function cgEvidenceUrl(value: CgReference, start: number, end: number, config: CgConfig) {
  const ref = parseCgReference(value),
    base = api(config);
  return ref.kind === "coin"
    ? `${base}/coins/${ref.coinId}/ohlc/range?vs_currency=usd&from=${start}&to=${end}&interval=hourly`
    : `${base}/onchain/networks/${networks[ref.network]}/pools/${ref.pool}/ohlcv/second?aggregate=1&limit=1000&currency=usd&token=${ref.token}&before_timestamp=${end - 1}&include_empty_intervals=false`;
}
export async function readCgCandles(
  value: unknown,
  start: number,
  end: number,
  config: CgConfig,
  fetcher: typeof fetch = fetch,
): Promise<{
  candles: CgCandle[];
  source: string;
  reference: CgReference;
  poolReserveUsd?: number;
}> {
  const ref = parseCgReference(value),
    step = ref.intervalSeconds;
  api(config);
  if (
    ![start, end].every(Number.isSafeInteger) ||
    start % step ||
    end % step ||
    end <= start ||
    end - start > cgBatchLimit(ref) * step
  )
    throw new Error("Invalid Analyst verification window");
  let reserve: number | undefined;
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
    const amount = Number(pool.attributes.reserve_in_usd);
    if (Number.isFinite(amount) && amount > 0) reserve = amount;
  }
  const source = cgEvidenceUrl(ref, start, end, config),
    raw = await read(source, config, fetcher);
  const meta = object(raw) ? raw["meta"] : null,
    selectedMeta = ref.kind === "pool" && object(meta) ? meta["base"] : null;
  if (
    ref.kind === "pool" &&
    (!object(selectedMeta) || !same(ref.network, selectedMeta["address"], ref.token))
  )
    throw new Error("CoinGecko returned a different historical token");
  const data = object(raw) ? raw["data"] : null,
    attr = object(data) ? data["attributes"] : null;
  const rows = ref.kind === "coin" ? raw : object(attr) ? attr["ohlcv_list"] : null;
  if (!Array.isArray(rows) || rows.length > 1000)
    throw new Error("Invalid CoinGecko candle response");
  const candles: CgCandle[] = [],
    seen = new Set<number>();
  for (const row of rows) {
    if (
      !Array.isArray(row) ||
      row.length !== (ref.kind === "coin" ? 5 : 6) ||
      row.some((x) => typeof x !== "number" || !Number.isFinite(x))
    )
      throw new Error("Malformed CoinGecko candle");
    const closeAt = ref.kind === "coin" ? row[0] / 1000 : row[0] + step;
    if (!Number.isSafeInteger(closeAt) || closeAt % step)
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
    candles.push(
      ref.kind === "coin"
        ? [closeAt, open, high, low, close]
        : [closeAt, open, high, low, close, row[5]],
    );
  }
  return {
    candles: candles.sort((a, b) => a[0] - b[0]),
    source,
    reference: ref,
    ...(reserve !== undefined ? { poolReserveUsd: reserve } : {}),
  };
}

/** Authenticated rollout check; fetches evidence without claiming or grading jobs. */
export async function checkCgReadiness(
  config: CgConfig,
  fetcher: typeof fetch = fetch,
  clock = Date.now,
) {
  const configured = Boolean(config.proKey?.trim());
  const check = async (identity: { coinId: string } | { network: string; token: string }) => {
    if (!configured) return { accessible: false, confirmedSamples: 0 };
    try {
      const reference = await prepareCgReference(identity, config, fetcher);
      const end =
        Math.floor((clock() / 1000 - CG_CONFIRMATION_SECONDS) / reference.intervalSeconds) *
        reference.intervalSeconds;
      const result = await readCgCandles(
        reference,
        end -
          (reference.kind === "pool" ? cgBatchLimit(reference) : 10) * reference.intervalSeconds,
        end,
        config,
        fetcher,
      );
      return { accessible: true, confirmedSamples: result.candles.length };
    } catch {
      // Do not return credentials, headers, upstream responses, or exception text.
      return { accessible: false, confirmedSamples: 0 };
    }
  };
  const catalog = await check({ coinId: "solana" });
  const pool = await check({
    network: "solana",
    token: "So11111111111111111111111111111111111111112",
  });
  return {
    configured,
    catalog,
    pool,
    ready: configured && catalog.accessible && pool.accessible,
  };
}
