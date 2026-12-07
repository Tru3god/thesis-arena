import { PredictionEvidence } from "./prediction-evidence";
import { ArrowUpRight, ChevronDown, Info } from "lucide-react";
import { marketRefresh, usd } from "@/lib/market-display";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { getThesisMarket } from "@/lib/market.functions";
import { performance } from "@/lib/onchain-input";
import { priceComparison } from "@/lib/market-input";
import { MarketError, PriceChart, ProviderCredit, QuoteStats } from "./token-market";

const compactUsd = (value: number | null) =>
  value === null
    ? "—"
    : new Intl.NumberFormat("en-US", {
        style: "currency",
        currency: "USD",
        notation: "compact",
        maximumFractionDigits: 2,
      }).format(value);

export function ThesisMarketTracking({ thesisId }: { thesisId: string }) {
  const tracking = useQuery({
    queryKey: ["thesis-market", thesisId],
    queryFn: () => getThesisMarket({ data: { thesisId } }),
    ...marketRefresh,
  });
  const data = tracking.data;
  const target =
    data?.thesis.target_price === null || data?.thesis.target_price === undefined
      ? null
      : Number(data.thesis.target_price);
  const comparison = data?.quote ? priceComparison(data.quote, target, data.thesis.position) : null;
  const baseline = data?.baseline;
  const fresh =
    data?.quote &&
    Number.isFinite(Date.parse(data.quote.updatedAt)) &&
    Date.now() - Date.parse(data.quote.updatedAt) <= 900000 &&
    Date.now() - Date.parse(data.quote.updatedAt) >= -60000;
  const live =
    baseline && fresh && data?.quote?.price
      ? performance(baseline.price, data.quote.price, target, data.thesis.position)
      : null;
  const expired = data?.thesis.expires_at && Date.parse(data.thesis.expires_at) < Date.now();
  return (
    <section className="market-section thesis-tracking">
      <span className="eyebrow">MARKET CONTEXT</span>
      {tracking.isPending ? (
        <p role="status">Loading token price…</p>
      ) : tracking.isError ? (
        <MarketError
          message="Price tracking could not be refreshed."
          retry={() => void tracking.refetch()}
        />
      ) : !data ? (
        <p>This thesis is unavailable.</p>
      ) : !data.token ? (
        <p>
          No unique token matches the original asset name and ticker. Market tracking is unavailable
          for this publication.
        </p>
      ) : (
        <>
          <header className="tracking-token-heading">
            <h2>{data.token.name}</h2>
            <span>
              {data.token.symbol.toUpperCase()}
              {data.token.onchain ? ` · ${data.token.onchain.network}` : ""}
            </span>
            <span className="tracking-live-label">
              {live ? "Live performance" : "Market snapshot"}
            </span>
          </header>
          <div className="tracking-performance-panel">
            <dl className="tracking-performance-stats">
              <div>
                <dt>{fresh ? "Current price" : "Last quoted price"}</dt>
                <dd>{data.quote ? usd(data.quote.price) : "—"}</dd>
              </div>
              <div>
                <dt>Since publication</dt>
                <dd
                  className={
                    live
                      ? live.change < 0
                        ? "tracking-negative"
                        : live.change > 0
                          ? "tracking-positive"
                          : ""
                      : ""
                  }
                >
                  {live ? `${live.change > 0 ? "+" : ""}${live.change.toFixed(2)}%` : "—"}
                </dd>
              </div>
              <div>
                <dt>Original target</dt>
                <dd>
                  {target !== null && Number.isFinite(target) && target > 0
                    ? usd(target)
                    : data.thesis.target || "Not specified"}
                </dd>
              </div>
              <div>
                <dt>Deadline</dt>
                <dd>
                  {data.thesis.expires_at ? (
                    <time dateTime={data.thesis.expires_at}>
                      {new Date(data.thesis.expires_at).toLocaleDateString("en-US", {
                        month: "short",
                        day: "numeric",
                        year: "numeric",
                      })}
                    </time>
                  ) : (
                    "Not specified"
                  )}
                </dd>
              </div>
            </dl>
            <div className="tracking-price-comparison">
              {comparison ? (
                <p>
                  {comparison.gapPercent === 0
                    ? "Price is at the original target."
                    : `Price is ${Math.abs(comparison.gapPercent).toFixed(2)}% ${comparison.gapPercent < 0 ? "below" : "above"} target.`}
                </p>
              ) : (
                <p className="quiet-copy">
                  A fresh quote and an unambiguous positive numeric target are needed for a price
                  comparison.
                </p>
              )}
              {baseline ? (
                <p className="quiet-copy">
                  Publication price {usd(baseline.price)} ·{" "}
                  <time dateTime={baseline.observedAt}>
                    {new Date(baseline.observedAt).toLocaleDateString("en-US", {
                      month: "short",
                      day: "numeric",
                      year: "numeric",
                    })}
                  </time>
                </p>
              ) : null}
              {!live && (
                <p className="quiet-copy">
                  No verified publication snapshot and fresh quote are available for a live return.
                  Historical entry prices are not invented.
                </p>
              )}
              {data.quote && !fresh && (
                <p role="status" className="quiet-copy">
                  Quote is stale or has an invalid timestamp; live comparisons are unavailable.
                </p>
              )}
              {!data.quote && <p className="quiet-copy">No current quote is available.</p>}
              {expired && <p className="quiet-copy">Deadline passed.</p>}
            </div>
          </div>
          {data.quote && (
            <p className="quiet-copy tracking-quote-credit">
              {data.quote.source && (
                <>
                  Price: {data.quote.source}
                  {data.quote.source !== "CoinGecko" ? " (backup)" : ""} ·{" "}
                </>
              )}
              Quote observed{" "}
              <time dateTime={data.quote.updatedAt}>
                {new Date(data.quote.updatedAt).toLocaleString()}
              </time>
            </p>
          )}
          <p className="tracking-outcome-note">
            <Info size={17} aria-hidden="true" />
            Live performance is not a verified outcome.
          </p>
          <PriceChart tokenId={data.token.id} target={target} onchain={data.token.onchain} />
          <details className="tracking-disclosure">
            <summary>
              <ChevronDown size={18} aria-hidden="true" />
              <span>Market details</span>
              <span className="tracking-disclosure-overview">
                {data.quote
                  ? `Market cap ${compactUsd(data.quote.marketCap)} · 24h volume ${compactUsd(data.quote.volume)}`
                  : "Quote unavailable"}
              </span>
            </summary>
            <div className="tracking-disclosure-body">
              {data.token.onchain ? (
                <Link
                  className="tracking-contract-link"
                  to="/onchain/$network/$address"
                  params={data.token.onchain}
                >
                  {data.token.onchain.network} · {data.token.onchain.address}
                  <ArrowUpRight size={16} aria-hidden="true" />
                </Link>
              ) : (
                <Link
                  className="icon-text-link"
                  to="/tokens/$tokenId"
                  params={{ tokenId: data.token.id }}
                >
                  Open {data.token.name} research <ArrowUpRight size={16} aria-hidden="true" />
                </Link>
              )}
              {data.quote && <QuoteStats quote={data.quote} />}
              {baseline && (
                <p className="quiet-copy">
                  Publication snapshot: {usd(baseline.price)} · {baseline.source} ·{" "}
                  <time dateTime={baseline.observedAt}>
                    {new Date(baseline.observedAt).toLocaleString()}
                  </time>
                </p>
              )}
              {data.thesis.expires_at && (
                <p className="quiet-copy">
                  Original deadline:{" "}
                  <time dateTime={data.thesis.expires_at}>
                    {new Date(data.thesis.expires_at).toLocaleString()}
                  </time>
                </p>
              )}
              <p className="quiet-copy">
                Live prices do not determine resolved outcomes or verified accuracy.
              </p>
              {data.token.onchain ? (
                <p className="quiet-copy">
                  Provider observation times do not guarantee the last trade time. DexScreener
                  volume is from the selected pool. Live movement is indicative, not realized
                  investment return.
                </p>
              ) : (
                <ProviderCredit />
              )}
            </div>
          </details>
          <PredictionEvidence
            token={data.token}
            publishedAt={data.thesis.created_at}
            deadline={data.thesis.expires_at}
            target={target}
            position={data.thesis.position}
          />
        </>
      )}
    </section>
  );
}
