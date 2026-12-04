import { PredictionEvidence } from "./prediction-evidence";
import { ArrowRight } from "lucide-react";
import { marketRefresh, usd } from "@/lib/market-display";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { getThesisMarket } from "@/lib/market.functions";
import { performance } from "@/lib/onchain-input";
import { priceComparison } from "@/lib/market-input";
import { MarketError, PriceChart, ProviderCredit, QuoteStats } from "./token-market";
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
      <h2>PRICE TRACKING.</h2>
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
          {!data.token.onchain ? (
            <Link
              to="/tokens/$tokenId"
              params={{ tokenId: data.token.id }}
              className="icon-text-link"
            >
              {data.token.name} · {data.token.symbol.toUpperCase()}{" "}
              <ArrowRight size={16} aria-hidden="true" />
            </Link>
          ) : (
            <Link to="/onchain/$network/$address" params={data.token.onchain}>
              {data.token.name} · {data.token.symbol.toUpperCase()}
              <br />
              <small>
                {data.token.onchain.network} · {data.token.onchain.address}
              </small>
            </Link>
          )}
          {live && baseline ? (
            <div>
              <h3>LIVE PERFORMANCE</h3>
              <p>
                Publication snapshot: {usd(baseline.price)} · {baseline.source} ·{" "}
                {new Date(baseline.observedAt).toLocaleString()}
              </p>
              <p>
                Price movement: {live.change.toFixed(2)}% · Directional movement:{" "}
                {live.directional.toFixed(2)}%
              </p>
              {live.progress !== null && (
                <>
                  <p>Target progress: {live.progress.toFixed(2)}%</p>
                  <progress
                    aria-label="Progress toward original target"
                    value={Math.max(0, Math.min(100, live.progress))}
                    max={100}
                  />
                </>
              )}
            </div>
          ) : (
            <p>
              No verified publication snapshot and fresh quote are available for a live return.
              Historical entry prices are not invented.
            </p>
          )}
          {data.quote ? <QuoteStats quote={data.quote} /> : <p>No current quote is available.</p>}
          <p>
            Original target:{" "}
            <strong>
              {target !== null && Number.isFinite(target) && target > 0
                ? `${usd(target)} USD`
                : data.thesis.target || "Not specified"}
            </strong>
          </p>
          {data.thesis.expires_at && (
            <p>
              Original deadline:{" "}
              <time dateTime={data.thesis.expires_at}>
                {new Date(data.thesis.expires_at).toLocaleString()}
              </time>
              {expired ? " · Deadline passed" : ""}
            </p>
          )}
          {comparison ? (
            <p>
              Current price comparison:{" "}
              <strong>
                {comparison.meetsTarget
                  ? "At or beyond the original target"
                  : data.thesis.position === "Bullish"
                    ? "Below the original target"
                    : "Above the original target"}
              </strong>{" "}
              ({comparison.gapPercent.toFixed(2)}% from target).
            </p>
          ) : (
            <p>
              A fresh quote and an unambiguous positive numeric target are needed for a price
              comparison.
            </p>
          )}
          <p className="quiet-copy">
            Live prices do not determine resolved outcomes or verified accuracy
            {expired ? "; this prediction’s deadline has passed" : ""}.
          </p>
          <PredictionEvidence
            token={data.token}
            publishedAt={data.thesis.created_at}
            deadline={data.thesis.expires_at}
            target={target}
            position={data.thesis.position}
          />
          <PriceChart tokenId={data.token.id} target={target} onchain={data.token.onchain} />
          {data.token.onchain ? (
            <p className="quiet-copy">
              Provider observation times do not guarantee the last trade time. DexScreener volume is
              from the selected pool. Live movement is indicative, not realized investment return.
            </p>
          ) : (
            <ProviderCredit />
          )}
        </>
      )}
    </section>
  );
}
