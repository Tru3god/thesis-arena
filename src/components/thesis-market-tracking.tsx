import { marketRefresh, usd } from "@/lib/market-display";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { getThesisMarket } from "@/lib/market.functions";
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
          <Link to="/tokens/$tokenId" params={{ tokenId: data.token.id }}>
            {data.token.name} · {data.token.symbol.toUpperCase()} →
          </Link>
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
            This compares the current price with the original target
            {expired ? " after its deadline" : ""}. It does not establish a historical outcome,
            check invalidation conditions, or change verified accuracy.
          </p>
          <PriceChart tokenId={data.token.id} target={target} />
          <ProviderCredit />
        </>
      )}
    </section>
  );
}
