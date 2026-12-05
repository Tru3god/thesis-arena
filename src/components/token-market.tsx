import { BrandMark } from "./brand-mark";
import { MakeTokenThesis } from "./make-token-thesis";
import { ArrowLeft, Search, RefreshCw, Compass } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { MarketChart } from "./market-chart";
import type { OnchainRef } from "@/lib/onchain-input";
import { Button } from "@/components/ui/button";
import { SiteLayout, Feed } from "@/components/thesis-ui";
import { useSession } from "@/hooks/use-session";
import {
  getMarkets,
  getOnchainToken,
  getToken,
  getTokenChart,
  getOnchainChart,
  searchTokens,
  searchOnchainTokens,
  watchStatus,
  setWatching,
  getWatchlist,
  listTokenTheses,
  listFollowedTokenTheses,
} from "@/lib/market.functions";
import type { TokenQuote, TokenIdentity } from "@/lib/market-input";
import { marketRefresh, usd } from "@/lib/market-display";
export function MarketError({ message, retry }: { message: string; retry: () => void }) {
  return (
    <p role="alert" className="market-error">
      {message}{" "}
      <Button variant="outline" onClick={retry}>
        Retry
      </Button>
    </p>
  );
}
export function ProviderCredit() {
  return (
    <p className="quiet-copy market-credit">
      USD quotes · Provider shown with each quote · Directory:{" "}
      <a href="https://www.coingecko.com/en/api" target="_blank" rel="noopener noreferrer">
        Data by CoinGecko API
      </a>
      {" · Backup sources are labelled when used"}· Quotes refresh every minute; provider timestamps
      show their age.
    </p>
  );
}
export function QuoteStats({ quote }: { quote: TokenQuote }) {
  const age = Date.now() - Date.parse(quote.updatedAt);
  return (
    <>
      <dl className="token-stats">
        <div>
          <dt>PRICE / USD</dt>
          <dd>{usd(quote.price)}</dd>
        </div>
        <div>
          <dt>24H CHANGE</dt>
          <dd>{quote.change24h === null ? "—" : `${quote.change24h.toFixed(2)}%`}</dd>
        </div>
        <div>
          <dt>MARKET CAP</dt>
          <dd>{usd(quote.marketCap)}</dd>
        </div>
        <div>
          <dt>24H VOLUME</dt>
          <dd>{usd(quote.volume)}</dd>
        </div>
      </dl>
      <p className="quiet-copy">
        {quote.source && (
          <>
            Price: {quote.source}
            {quote.source !== "CoinGecko" ? " (backup)" : ""} ·{" "}
            {quote.metricsSource && <>Market cap and volume: {quote.metricsSource} · </>}
          </>
        )}
        Quote observed at{" "}
        <time dateTime={quote.updatedAt}>{new Date(quote.updatedAt).toLocaleString()}</time>
        {age > 900_000 || age < -60_000
          ? " · Stale or invalid timestamp; target comparison unavailable."
          : ""}
      </p>
      {(quote.source === "Kraken" || quote.source === "Coinbase") && (
        <p className="quiet-copy">
          Exchange price snapshot. Market cap, total USD volume and 24-hour change are unavailable.
        </p>
      )}
    </>
  );
}
export function PriceChart({
  tokenId,
  target,
  onchain,
}: {
  tokenId: string;
  target?: number | null | undefined;
  onchain?: OnchainRef | undefined;
}) {
  const [days, setDays] = useState<1 | 7 | 30 | 90>(7);
  const chart = useQuery({
    queryKey: ["token-chart", tokenId, days],
    queryFn: () =>
      onchain
        ? getOnchainChart({ data: { ...onchain, days } })
        : getTokenChart({ data: { tokenId, days } }),
    staleTime: 300_000,
    refetchInterval: 300_000,
    retry: false,
  });
  return (
    <section className="token-chart" aria-label="Token price history">
      <div className="market-toolbar">
        <h3>PRICE HISTORY / USD</h3>
        <div role="group" aria-label="Chart timeframe">
          {([1, 7, 30, 90] as const).map((value) => (
            <Button
              key={value}
              variant={days === value ? "default" : "outline"}
              aria-pressed={days === value}
              onClick={() => setDays(value)}
            >
              {value}D
            </Button>
          ))}
        </div>
      </div>
      {chart.isPending ? (
        <p role="status">Loading price history…</p>
      ) : chart.isError ? (
        <MarketError
          message={
            chart.error.message === "Market provider is busy. Please retry in a minute." ||
            chart.error.message === "Market data request limit reached. Please retry in a minute."
              ? "Price history is temporarily rate-limited. Retry in a minute."
              : "Price history could not be refreshed. Please retry."
          }
          retry={() => void chart.refetch()}
        />
      ) : !chart.data.points.length ? (
        <p>No price history is available for this period.</p>
      ) : (
        <>
          <p className="quiet-copy">
            Chart source: {chart.data.source}
            {chart.data.source !== "CoinGecko" ? " (backup)" : ""} · USD · Retrieved{" "}
            {new Date(chart.data.retrievedAt).toLocaleString()}
          </p>
          {chart.data.stale && (
            <div>
              <p role="status">
                Showing cached history because chart providers are unavailable. This chart is not
                current.
              </p>
              <Button
                variant="outline"
                disabled={chart.isFetching}
                onClick={() => void chart.refetch()}
              >
                Retry live history
              </Button>
            </div>
          )}
          <MarketChart points={chart.data.points} target={target} />
          <p className="quiet-copy">
            Historical samples from {new Date(chart.data.points[0]!.time).toLocaleString()} to{" "}
            {new Date(chart.data.points[chart.data.points.length - 1]!.time).toLocaleString()}.
            Sampled prices do not establish whether a thesis met every original condition.
          </p>
        </>
      )}
    </section>
  );
}
function Pagination({
  page,
  more,
  setPage,
}: {
  page: number;
  more: boolean;
  setPage: (page: number) => void;
}) {
  return (
    <div className="market-toolbar">
      <Button variant="outline" disabled={!page} onClick={() => setPage(page - 1)}>
        Previous
      </Button>
      <span>Page {page + 1}</span>
      <Button variant="outline" disabled={!more} onClick={() => setPage(page + 1)}>
        Next
      </Button>
    </div>
  );
}
function ExplorerTokenRow({
  token,
  quote,
  selected,
  inspect,
  showIdentity = false,
}: {
  token: TokenIdentity;
  quote?: TokenQuote | undefined;
  selected: boolean;
  inspect: () => void;
  showIdentity?: boolean;
}) {
  return (
    <li className="explorer-market-row" data-selected={selected || undefined}>
      <span className="explorer-token-icon" aria-hidden="true">
        {token.symbol.slice(0, 2).toUpperCase()}
        {quote?.image && (
          <img
            src={quote.image}
            alt=""
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={(e) => {
              e.currentTarget.hidden = true;
            }}
          />
        )}
      </span>
      <span className="explorer-token-name">
        {token.onchain ? (
          <Link to="/onchain/$network/$address" params={token.onchain}>
            {token.name}
          </Link>
        ) : (
          <Link to="/tokens/$tokenId" params={{ tokenId: token.id }}>
            {token.name}
          </Link>
        )}
        <small>
          {token.symbol.toUpperCase()} ·{" "}
          {token.onchain?.network ??
            (quote ? (quote.source ?? "CoinGecko") : (token.directorySource ?? "Catalog"))}
        </small>
        {showIdentity && (
          <small className="explorer-contract">{token.onchain?.address ?? token.id}</small>
        )}
      </span>
      <span className="explorer-quote">
        <strong>{quote ? usd(quote.price) : "—"}</strong>
        {quote ? (
          <small
            className={
              quote.change24h === null
                ? ""
                : quote.change24h >= 0
                  ? "explorer-positive"
                  : "explorer-negative"
            }
          >
            {quote.change24h === null
              ? "—"
              : `${quote.change24h > 0 ? "+" : ""}${quote.change24h.toFixed(2)}%`}
          </small>
        ) : (
          <small>Price not loaded</small>
        )}
        {quote?.stale && (
          <small>
            Cached ·{" "}
            <time dateTime={quote.updatedAt}>{new Date(quote.updatedAt).toLocaleTimeString()}</time>
          </small>
        )}
      </span>
      <button
        type="button"
        className="explorer-inspect"
        aria-label={`Inspect ${token.name}`}
        aria-pressed={selected}
        onClick={inspect}
      >
        Inspect
      </button>
    </li>
  );
}
const explorerNetworks = [
  { id: "all", name: "All networks", query: "" },
  { id: "ethereum", name: "Ethereum", query: "ETH" },
  { id: "solana", name: "Solana", query: "SOL" },
  { id: "base", name: "Base", query: "USDC" },
  { id: "bsc", name: "BNB Chain", query: "BNB" },
  { id: "polygon", name: "Polygon", query: "POL" },
  { id: "arbitrum", name: "Arbitrum", query: "ARB" },
] as const;
function ExplorerTokenDetails({ token }: { token: TokenIdentity }) {
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    if (window.matchMedia("(max-width: 1050px)").matches) {
      panel.current?.scrollIntoView?.({
        block: "start",
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
          ? "instant"
          : "smooth",
      });
    }
  }, [token.id]);
  const details = useQuery({
    queryKey: ["explorer-token", token.id, token.onchain?.network, token.onchain?.address],
    queryFn: async () =>
      token.onchain
        ? { quote: await getOnchainToken({ data: token.onchain }), quoteError: null }
        : getToken({ data: { tokenId: token.id } }),
    ...marketRefresh,
  });
  return (
    <section
      ref={panel}
      className="explorer-panel explorer-details"
      aria-label="Selected token details"
    >
      <div className="explorer-panel-heading">
        <span className="eyebrow">TOKEN OVERVIEW</span>
        <span className="explorer-symbol">{token.symbol.toUpperCase()}</span>
      </div>
      <h2>{token.name}</h2>
      <p className="explorer-identity">
        {token.onchain ? `${token.onchain.network} · ${token.onchain.address}` : token.id}
      </p>
      {details.isPending ? (
        <p role="status">Loading market snapshot…</p>
      ) : details.isError ? (
        <MarketError
          message="Market snapshot is unavailable."
          retry={() => void details.refetch()}
        />
      ) : !details.data ? (
        <p role="status">This token is no longer available. Choose another result.</p>
      ) : (
        <>
          {details.data.quoteError && <p role="status">{details.data.quoteError}</p>}
          {details.data.quote && (
            <>
              <QuoteStats quote={details.data.quote} />
              <MakeTokenThesis token={details.data.quote} />
            </>
          )}
        </>
      )}
      <PriceChart tokenId={token.id} onchain={token.onchain} />
      {token.onchain ? (
        <Link className="explorer-open" to="/onchain/$network/$address" params={token.onchain}>
          Open token research
        </Link>
      ) : (
        <Link className="explorer-open" to="/tokens/$tokenId" params={{ tokenId: token.id }}>
          Open token research and watchlist
        </Link>
      )}
    </section>
  );
}
export function TokenMarketPage({ initialSearch = "" }: { initialSearch?: string }) {
  const [onchainSearch, setOnchainSearch] = useState(false);
  const [network, setNetwork] = useState("all");
  const [page, setPage] = useState(0);
  const [input, setInput] = useState(initialSearch);
  const [search, setSearch] = useState(initialSearch);
  const [tab, setTab] = useState<"market" | "watchlist">("market");
  const [selected, setSelected] = useState<TokenIdentity | null>(null);
  const [sort, setSort] = useState("relevance");
  const { user, ready } = useSession();
  const market = useQuery({
    queryKey: ["token-markets", page],
    queryFn: () => getMarkets({ data: { page } }),
    enabled: tab === "market" && !search,
    ...marketRefresh,
  });
  const results = useQuery({
    queryKey: ["token-search", search, onchainSearch],
    queryFn: () =>
      onchainSearch
        ? searchOnchainTokens({ data: { query: search } })
        : searchTokens({ data: { query: search } }),
    enabled: tab === "market" && search.length >= 2,
    staleTime: 300_000,
    retry: false,
  });
  const searchFor = (value: string) => {
    setInput(value);
    setSearch(value.trim());
    setPage(0);
    setSelected(null);
    setTab("market");
  };
  const coins = [...(market.data?.coins ?? [])].sort((a, b) =>
    sort === "volume"
      ? (b.volume ?? -Infinity) - (a.volume ?? -Infinity)
      : sort === "change"
        ? (b.change24h ?? -Infinity) - (a.change24h ?? -Infinity)
        : sort === "cap"
          ? (b.marketCap ?? -Infinity) - (a.marketCap ?? -Infinity)
          : 0,
  );
  const matches = (results.data?.tokens ?? []).filter(
    (t) => network === "all" || t.onchain?.network === network,
  );
  return (
    <SiteLayout>
      <div className="container-wide token-explorer">
        <div className="explorer-breadcrumb">
          Research <span>/</span> Token Explorer
        </div>
        <section className="explorer-hero" aria-labelledby="explorer-title">
          <div className="explorer-orbits" aria-hidden="true">
            <i />
            <i />
            <i />
            <span>
              <BrandMark />
            </span>
          </div>
          <div className="explorer-hero-content">
            <span className="eyebrow">DISCOVER. RESEARCH. BUILD YOUR THESIS.</span>
            <h1 id="explorer-title">Token Explorer</h1>
            <p>Find tokens across chains. Turn market evidence into your next thesis.</p>
            <form
              className="explorer-search"
              role="search"
              onSubmit={(e) => {
                e.preventDefault();
                searchFor(input);
              }}
            >
              <Search size={20} aria-hidden="true" />
              <label className="sr-only" htmlFor="market-search">
                Search token name or ticker
              </label>
              <input
                id="market-search"
                minLength={2}
                maxLength={64}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Token name, symbol or address"
              />
              <Button type="submit">Search</Button>
              {search && (
                <Button type="button" variant="ghost" onClick={() => searchFor("")}>
                  Clear
                </Button>
              )}
            </form>
            <div className="explorer-suggestions">
              <span>Try</span>
              {["USDC", "WETH", "JUP"].map((q) => (
                <button type="button" key={q} onClick={() => searchFor(q)}>
                  {q}
                </button>
              ))}
            </div>
          </div>
        </section>
        <div className="explorer-network-bar" role="group" aria-label="Filter by network">
          {explorerNetworks.map((n) => (
            <button
              key={n.id}
              type="button"
              aria-pressed={network === n.id}
              onClick={() => {
                setNetwork(n.id);
                setSelected(null);
                if (n.id !== "all") {
                  setOnchainSearch(true);
                  searchFor(input.trim().length >= 2 ? input.trim() : n.query);
                } else {
                  setOnchainSearch(false);
                  searchFor("");
                }
              }}
            >
              <span className={`explorer-network-dot network-${n.id}`} aria-hidden="true" />
              {n.name}
            </button>
          ))}
        </div>
        <div className="explorer-view-bar">
          <div role="group" aria-label="Token view">
            <Button
              aria-pressed={tab === "market"}
              variant={tab === "market" ? "default" : "ghost"}
              onClick={() => setTab("market")}
            >
              Markets
            </Button>
            <Button
              aria-pressed={tab === "watchlist"}
              variant={tab === "watchlist" ? "default" : "ghost"}
              onClick={() => setTab("watchlist")}
            >
              My watchlist
            </Button>
          </div>
          <label className="checkbox-control">
            <input
              type="checkbox"
              checked={onchainSearch}
              onChange={(e) => {
                setOnchainSearch(e.target.checked);
                setNetwork("all");
                setSelected(null);
              }}
            />{" "}
            Search on-chain tokens by ticker or contract
          </label>
        </div>
        {tab === "watchlist" ? (
          <section className="explorer-panel explorer-watchlist" aria-label="Private watchlist">
            {!ready ? (
              <p role="status">Loading account…</p>
            ) : user ? (
              <PrivateWatchlist key={user.id} userId={user.id} />
            ) : (
              <p>
                <Link to="/auth" search={{ next: "/tokens" }}>
                  Sign in
                </Link>{" "}
                to view your private watchlist.
              </p>
            )}
          </section>
        ) : (
          <div className="explorer-workspace">
            <section
              className="explorer-panel explorer-results"
              aria-labelledby="explorer-results-title"
            >
              <header className="explorer-panel-heading">
                <div>
                  <h2 id="explorer-results-title">Token markets</h2>
                  <p>{search ? `Matches for “${search}”` : "Explore the market directory"}</p>
                </div>
                <Button
                  variant="ghost"
                  aria-label="Refresh market data"
                  onClick={() => void (search ? results.refetch() : market.refetch())}
                  disabled={search ? results.isFetching : market.isFetching}
                >
                  <RefreshCw size={18} aria-hidden="true" />
                </Button>
              </header>
              <div className="explorer-sort">
                <span>{search ? `${matches.length} loaded matches` : "USD market quotes"}</span>
                {!search && (
                  <label>
                    Sort by{" "}
                    <select
                      aria-label="Sort token markets"
                      value={sort}
                      onChange={(e) => setSort(e.target.value)}
                    >
                      <option value="relevance">Market rank</option>
                      <option value="volume">24h volume</option>
                      <option value="cap">Market cap</option>
                      <option value="change">24h change</option>
                    </select>
                  </label>
                )}
              </div>
              {search ? (
                results.isPending ? (
                  <p role="status">Searching tokens…</p>
                ) : results.isError ? (
                  <MarketError
                    message="Token search is unavailable."
                    retry={() => void results.refetch()}
                  />
                ) : (
                  <>
                    {results.data?.source === "DexScreener" && (
                      <p role="status">
                        Showing backup on-chain results from DexScreener. Select the correct network
                        and contract address.
                      </p>
                    )}
                    {results.data?.source === "CoinMarketCap" && (
                      <p role="status">Showing backup CoinMarketCap directory results.</p>
                    )}
                    {network !== "all" && (
                      <p className="quiet-copy">
                        Network filter applies to the loaded search matches. Refine your search if
                        your token is missing.
                      </p>
                    )}
                    <ul className="explorer-token-list">
                      {matches.map((token) => (
                        <ExplorerTokenRow
                          key={token.id}
                          token={token}
                          quote={market.data?.coins.find((coin) => coin.id === token.id)}
                          showIdentity
                          selected={selected?.id === token.id}
                          inspect={() => setSelected(token)}
                        />
                      ))}
                    </ul>
                    {!matches.length && (
                      <p className="explorer-empty">
                        No matching tokens.
                        {network !== "all" ? " Try another query or All networks." : ""}
                      </p>
                    )}
                    {results.data?.hasMore && (
                      <p className="quiet-copy">
                        Showing up to 20 matches. Refine your search to find a specific token.
                      </p>
                    )}
                  </>
                )
              ) : market.isPending ? (
                <p role="status">Loading markets…</p>
              ) : market.isError ? (
                <MarketError
                  message="Markets could not be refreshed."
                  retry={() => void market.refetch()}
                />
              ) : (
                <>
                  {market.data.stale && (
                    <p role="status">
                      Showing the last successful market snapshot because live listings could not be
                      refreshed. Cached quotes keep their original observation times; retry live
                      data shortly.
                    </p>
                  )}
                  {market.data.limited && (
                    <p role="status">
                      The full market directory is temporarily unavailable. Showing available live
                      Bitcoin, Ethereum and Solana quotes from backup providers. Unavailable metrics
                      are shown as —.
                    </p>
                  )}
                  <ul className="explorer-token-list">
                    {coins.map((coin) => (
                      <ExplorerTokenRow
                        key={coin.id}
                        token={coin}
                        quote={coin}
                        selected={selected?.id === coin.id}
                        inspect={() => setSelected(coin)}
                      />
                    ))}
                  </ul>
                  {!coins.length && (
                    <p className="explorer-empty">No markets are available right now.</p>
                  )}
                  {!market.data.limited && (
                    <Pagination
                      page={page}
                      more={market.data.hasMore}
                      setPage={(p) => {
                        setPage(p);
                        setSelected(null);
                      }}
                    />
                  )}
                </>
              )}
            </section>
            {selected ? (
              <ExplorerTokenDetails key={selected.id} token={selected} />
            ) : (
              <section
                className="explorer-panel explorer-details explorer-detail-empty"
                aria-label="Selected token details"
              >
                <Compass size={42} aria-hidden="true" />
                <span className="eyebrow">YOUR NEXT THESIS STARTS HERE</span>
                <h2>A closer look.</h2>
                <p>
                  Select Inspect on a token to explore its price, history and original network
                  identity.
                </p>
                <div className="explorer-empty-networks">
                  Ethereum · Solana · Base
                  <br />
                  BNB Chain · Polygon · Arbitrum
                </div>
              </section>
            )}
          </div>
        )}
        <ProviderCredit />
      </div>
    </SiteLayout>
  );
}

function PrivateWatchlist({ userId }: { userId: string }) {
  const [page, setPage] = useState(0);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const client = useQueryClient();
  const list = useQuery({
    queryKey: ["token-watchlist", userId, page],
    queryFn: () => getWatchlist({ data: { page } }),
    gcTime: 0,
    ...marketRefresh,
  });
  async function remove(tokenId: string) {
    if (busy) return;
    setBusy(tokenId);
    setError("");
    try {
      await setWatching({ data: { tokenId, watching: false } });
      await Promise.all([
        client.invalidateQueries({ queryKey: ["token-watchlist", userId] }),
        client.invalidateQueries({ queryKey: ["token-watch-status", userId] }),
      ]);
    } catch {
      setError("Could not remove this token. Please retry.");
    } finally {
      setBusy("");
    }
  }
  return (
    <>
      {error && <p role="alert">{error}</p>}
      {list.isPending ? (
        <p role="status">Loading your watchlist…</p>
      ) : list.isError ? (
        <MarketError
          message="Your watchlist could not be loaded."
          retry={() => void list.refetch()}
        />
      ) : (
        <>
          {list.data.quoteError && <p role="alert">{list.data.quoteError}</p>}
          {!list.data.rows.length && (
            <p>
              {page
                ? "No tokens on this page. Return to the previous page."
                : "Your watchlist is empty. Open a token and choose Watch token."}
            </p>
          )}
          <ul className="token-results">
            {list.data.rows.map((row) => (
              <li key={row.token_id}>
                <Link to="/tokens/$tokenId" params={{ tokenId: row.token_id }}>
                  {row.quote?.name ?? row.token_id}
                  <small>
                    {row.quote
                      ? `${usd(row.quote.price)} · ${new Date(row.quote.updatedAt).toLocaleString()}`
                      : "Quote unavailable"}
                  </small>
                </Link>
                <Button
                  variant="outline"
                  disabled={!!busy}
                  onClick={() => void remove(row.token_id)}
                >
                  {busy === row.token_id ? "Removing…" : "Remove"}
                </Button>
              </li>
            ))}
          </ul>
          <Pagination page={page} more={list.data.hasMore} setPage={setPage} />
        </>
      )}
    </>
  );
}
function WatchButton({ tokenId }: { tokenId: string }) {
  const { user, ready } = useSession();
  return !ready ? null : !user ? (
    <Button asChild variant="outline">
      <Link to="/auth" search={{ next: `/tokens/${tokenId}` }}>
        Sign in to watch
      </Link>
    </Button>
  ) : (
    <AuthenticatedWatchButton key={user.id} userId={user.id} tokenId={tokenId} />
  );
}
function AuthenticatedWatchButton({ userId, tokenId }: { userId: string; tokenId: string }) {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const status = useQuery({
    queryKey: ["token-watch-status", userId, tokenId],
    queryFn: () => watchStatus({ data: { tokenId } }),
    gcTime: 0,
    ...marketRefresh,
  });
  async function toggle() {
    if (busy || !status.isSuccess) return;
    setBusy(true);
    setError("");
    try {
      await setWatching({ data: { tokenId, watching: !status.data } });
      await Promise.all([
        client.invalidateQueries({ queryKey: ["token-watch-status", userId, tokenId] }),
        client.invalidateQueries({ queryKey: ["token-watchlist", userId] }),
      ]);
    } catch {
      setError("Could not update your watchlist. Please retry.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div>
      <Button
        variant="outline"
        disabled={busy || !status.isSuccess}
        aria-pressed={status.data === true}
        onClick={() => void toggle()}
      >
        {busy ? "Saving…" : status.data ? "Unwatch token" : "Watch token"}
      </Button>
      {error && <p role="alert">{error}</p>}
      {status.isError && (
        <MarketError
          message="Could not check your watchlist."
          retry={() => void status.refetch()}
        />
      )}
    </div>
  );
}
export function TokenDetailPage({ tokenId }: { tokenId: string }) {
  const token = useQuery({
    queryKey: ["token", tokenId],
    queryFn: () => getToken({ data: { tokenId } }),
    ...marketRefresh,
  });
  return (
    <SiteLayout>
      <section className="container-wide market-section">
        <Link to="/tokens" className="icon-text-link">
          <ArrowLeft size={16} aria-hidden="true" /> All tokens
        </Link>
        {token.isPending ? (
          <p role="status">Loading token…</p>
        ) : token.isError ? (
          <MarketError message="Token data is unavailable." retry={() => void token.refetch()} />
        ) : !token.data ? (
          <>
            <h1>Token not found.</h1>
            <p>Search the market directory for a valid token.</p>
          </>
        ) : (
          <>
            <div className="market-toolbar">
              <div>
                <span className="eyebrow">
                  {token.data.token.symbol.toUpperCase()} / {tokenId}
                </span>
                <h1>{token.data.token.name}</h1>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <WatchButton tokenId={tokenId} />
                <MakeTokenThesis token={token.data.token} />
              </div>
            </div>
            {token.data.quote ? (
              <QuoteStats quote={token.data.quote} />
            ) : token.data.quoteError ? (
              <MarketError message={token.data.quoteError} retry={() => void token.refetch()} />
            ) : (
              <p>There is no current quote for this token.</p>
            )}
            <PriceChart tokenId={tokenId} />
            <ProviderCredit />
            <TokenTheses tokenId={tokenId} />
          </>
        )}
      </section>
    </SiteLayout>
  );
}
function TokenTheses({ tokenId }: { tokenId: string }) {
  const { user, ready } = useSession();
  const [page, setPage] = useState(0);
  const feed = useQuery({
    queryKey: ["token-theses", tokenId, page, ready ? (user?.id ?? "public") : "pending"],
    queryFn: () =>
      user
        ? listFollowedTokenTheses({ data: { tokenId, page } })
        : listTokenTheses({ data: { tokenId, page } }),
    enabled: ready,
    gcTime: 0,
    staleTime: 30_000,
    refetchInterval: 30_000,
    retry: false,
  });
  return (
    <section>
      <h2>THESES ON THIS TOKEN.</h2>
      <p className="quiet-copy">Publications explicitly linked to this token when published.</p>
      {feed.isPending ? (
        <p role="status">Loading theses…</p>
      ) : feed.isError ? (
        <MarketError
          message="Token theses could not be loaded."
          retry={() => void feed.refetch()}
        />
      ) : (
        <>
          {feed.data.theses.length ? (
            <Feed
              theses={feed.data.theses}
              title="ON THE RECORD."
              kicker={user ? "FOLLOWING FIRST · NEWEST IN EACH GROUP" : "NEWEST FIRST"}
            />
          ) : (
            <p>No linked theses on this page yet.</p>
          )}
          <Pagination page={page} more={feed.data.hasMore} setPage={setPage} />
        </>
      )}
    </section>
  );
}
