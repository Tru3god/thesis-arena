import { MakeTokenThesis } from "./make-token-thesis";
import { ArrowLeft } from "lucide-react";
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { MarketChart } from "./market-chart";
import type { OnchainRef } from "@/lib/onchain-input";
import { Button } from "@/components/ui/button";
import { SiteLayout, Feed } from "@/components/thesis-ui";
import { useSession } from "@/hooks/use-session";
import {
  getMarkets,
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
import type { TokenQuote } from "@/lib/market-input";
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
function MarketTable({ coins }: { coins: TokenQuote[] }) {
  return (
    <div className="market-table-wrap">
      <table className="market-table">
        <caption>Token market data in USD</caption>
        <thead>
          <tr>
            {["TOKEN", "PRICE", "24H", "MARKET CAP", "24H VOLUME", "QUOTE TIME"].map((label) => (
              <th key={label}>{label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {coins.map((coin) => (
            <tr key={coin.id}>
              <td>
                <Link to="/tokens/$tokenId" params={{ tokenId: coin.id }}>
                  {coin.name} <strong>{coin.symbol.toUpperCase()}</strong>
                </Link>
                <small>
                  {coin.id}
                  {coin.source ? ` · ${coin.source}` : " · CoinGecko"}
                </small>
              </td>
              <td>{usd(coin.price)}</td>
              <td>{coin.change24h === null ? "—" : `${coin.change24h.toFixed(2)}%`}</td>
              <td>{usd(coin.marketCap)}</td>
              <td>{usd(coin.volume)}</td>
              <td>{new Date(coin.updatedAt).toLocaleString()}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
export function TokenMarketPage({ initialSearch = "" }: { initialSearch?: string }) {
  const [onchainSearch, setOnchainSearch] = useState(false);
  const [page, setPage] = useState(0);
  const [input, setInput] = useState(initialSearch);
  const [search, setSearch] = useState(initialSearch);
  const [tab, setTab] = useState<"market" | "watchlist">("market");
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
  return (
    <SiteLayout>
      <section className="page-intro container-wide">
        <span className="eyebrow">FOLLOW THE MARKET. KEEP THE RECORD.</span>
        <h1>
          TOKENS<span className="punctuation">.</span>
        </h1>
        <p>Explore real market data and keep a private watchlist.</p>
      </section>
      <section className="container-wide market-section">
        <div className="market-toolbar" role="group" aria-label="Token view">
          <Button
            aria-pressed={tab === "market"}
            variant={tab === "market" ? "default" : "outline"}
            onClick={() => setTab("market")}
          >
            Markets
          </Button>
          <Button
            aria-pressed={tab === "watchlist"}
            variant={tab === "watchlist" ? "default" : "outline"}
            onClick={() => setTab("watchlist")}
          >
            My watchlist
          </Button>
        </div>
        {tab === "watchlist" ? (
          !ready ? (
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
          )
        ) : (
          <>
            <label className="checkbox-control">
              <input
                type="checkbox"
                checked={onchainSearch}
                onChange={(e) => {
                  setOnchainSearch(e.target.checked);
                  setSearch("");
                }}
              />{" "}
              Search on-chain tokens by ticker or contract
            </label>
            <form
              className="market-search"
              onSubmit={(event) => {
                event.preventDefault();
                setSearch(input.trim());
                setPage(0);
              }}
            >
              <label htmlFor="market-search">Search token name or ticker</label>
              <input
                id="market-search"
                minLength={2}
                maxLength={64}
                value={input}
                onChange={(event) => setInput(event.target.value)}
                placeholder="Bitcoin or BTC"
              />
              <Button type="submit">Search</Button>
              {search && (
                <Button
                  variant="outline"
                  type="button"
                  onClick={() => {
                    setSearch("");
                    setInput("");
                  }}
                >
                  Clear
                </Button>
              )}
            </form>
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
                  {!onchainSearch && results.data?.source === "CoinMarketCap" && (
                    <p role="status">Showing backup CoinMarketCap directory results.</p>
                  )}
                  {onchainSearch && results.data?.source === "CoinGecko" && (
                    <p className="quiet-copy">Token discovery powered by CoinGecko API.</p>
                  )}
                  <ul className="token-results">
                    {results.data?.tokens.map((token) => (
                      <li key={token.id}>
                        {token.onchain ? (
                          <Link to="/onchain/$network/$address" params={token.onchain}>
                            {token.name} · {token.symbol.toUpperCase()}
                            <small>
                              {token.id}
                              {token.directorySource ? ` · ${token.directorySource}` : ""}
                            </small>
                          </Link>
                        ) : (
                          <Link to="/tokens/$tokenId" params={{ tokenId: token.id }}>
                            {token.name} · {token.symbol.toUpperCase()}
                            <small>
                              {token.id}
                              {token.directorySource ? ` · ${token.directorySource}` : ""}
                            </small>
                          </Link>
                        )}
                      </li>
                    ))}
                  </ul>
                  {!results.data?.tokens.length && <p>No matching tokens.</p>}
                  {results.data?.hasMore && (
                    <p>Showing 20 matches. Refine your search to find a specific token.</p>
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
                {market.data.limited && (
                  <p role="status">
                    The full market directory is temporarily unavailable. Showing available live
                    Bitcoin, Ethereum and Solana quotes from backup providers. Unavailable metrics
                    are shown as —.
                  </p>
                )}
                <MarketTable coins={market.data.coins} />
                {!market.data.limited && (
                  <Pagination page={page} more={market.data.hasMore} setPage={setPage} />
                )}
              </>
            )}
          </>
        )}
        <ProviderCredit />
      </section>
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
