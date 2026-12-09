import { useState } from "react";
import "./market-consensus.css";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { getMarketConsensus } from "@/lib/market-consensus.functions";
import {
  consensusIdentityKey,
  type ConsensusIdentity,
  type MarketConsensus,
} from "@/lib/market-consensus";

export function MarketConsensusCard({ identity }: { identity: ConsensusIdentity }) {
  const query = useQuery({
    queryKey: ["market-consensus", consensusIdentityKey(identity)],
    queryFn: () => getMarketConsensus({ data: identity }),
    staleTime: 60_000,
    refetchInterval: 300_000,
    refetchOnWindowFocus: true,
    retry: false,
  });
  return (
    <section className="market-consensus" aria-label="THESIS Market Consensus">
      <div className="market-consensus-heading">
        <div>
          <span className="eyebrow">THESIS MARKET CONSENSUS</span>
          <h3>Market consensus</h3>
        </div>
        <span className="market-consensus-window">Last 30 days</span>
      </div>
      {query.isPending ? (
        <p role="status">Loading community outlook…</p>
      ) : query.isError ? (
        <p role="alert">
          Market consensus is unavailable.{" "}
          <button type="button" onClick={() => void query.refetch()}>
            Retry
          </button>
        </p>
      ) : (
        <ConsensusSummary key={query.data.identityKey} data={query.data} />
      )}
    </section>
  );
}

export function ConsensusSummary({ data }: { data: MarketConsensus }) {
  const [shown, setShown] = useState(20);
  const score = (value: number | null) => (value === null ? "—" : `${value.toFixed(1)}/10`);
  return (
    <>
      <p className="market-consensus-label">
        <strong>{data.label}</strong>
        <span>
          {data.authors} {data.authors === 1 ? "author" : "authors"}
        </span>
      </p>
      {data.authors ? (
        <>
          <div
            className="market-consensus-bar"
            role="img"
            aria-label={`${data.bullish.share}% bullish, ${data.bearish.share}% bearish`}
          >
            <span style={{ width: `${data.bullish.share}%` }} />
          </div>
          <div className="market-consensus-split">
            <span>{data.bullish.share}% Bullish</span>
            <span>{data.bearish.share}% Bearish</span>
          </div>
          <dl className="market-consensus-conviction">
            <div>
              <dt>Bullish conviction</dt>
              <dd>{score(data.bullish.conviction)}</dd>
            </div>
            <div>
              <dt>Bearish conviction</dt>
              <dd>{score(data.bearish.conviction)}</dd>
            </div>
          </dl>
        </>
      ) : (
        <p className="quiet-copy">No qualifying open opinions in the last 30 days.</p>
      )}
      <p className="quiet-copy market-consensus-note">One latest qualifying opinion per author.</p>
      <details className="market-consensus-disclosure">
        <summary>Recency &amp; methodology</summary>
        <p>
          Recency-weighted bullish share:{" "}
          <strong>
            {data.recent.bullishShare === null ? "—" : `${data.recent.bullishShare}%`}
          </strong>
        </p>
        <p>{data.recent.authors7d} authors published in the last 7 days.</p>
        <p>
          Each author counts once in the main split. Conviction, followers, paid access and past
          accuracy do not increase voting power. Recency weighting is separate and uses a 7-day
          half-life.
        </p>
        <p>
          The latest publication per author is selected first. Expired, resolved, demo and reserved
          test publications are excluded; older opinions are not revived. Fewer than 5 authors means
          limited participation. With 5 or more, at least 60% on either side indicates a lean;
          otherwise the outlook is mixed.
        </p>
        <p>
          Conviction uses {data.bullish.convictionScores} bullish and{" "}
          {data.bearish.convictionScores} bearish valid scores. Missing scores stay unavailable.
        </p>
        <p>
          CoinGecko IDs and network/contract identities are counted separately; tickers alone are
          never matched.
        </p>
        <p>
          Updated <time dateTime={data.asOf}>{new Date(data.asOf).toLocaleString()}</time> ·
          Refreshes every 5 minutes while open.
        </p>
      </details>
      {data.authors > 0 && (
        <details className="market-consensus-disclosure">
          <summary>View theses</summary>
          <ul className="market-consensus-theses">
            {data.contributors.slice(0, shown).map((thesis) => (
              <li key={thesis.slug}>
                <Link to="/thesis/$id" params={{ id: thesis.slug }}>
                  {thesis.headline}
                </Link>
                <small>{thesis.position}</small>
              </li>
            ))}
          </ul>
          {shown < data.contributors.length && (
            <button type="button" onClick={() => setShown(shown + 20)}>
              Show more theses
            </button>
          )}
        </details>
      )}
      <p className="quiet-copy market-consensus-note">
        Published opinion, not verified accuracy or a prediction of returns.
      </p>
    </>
  );
}
