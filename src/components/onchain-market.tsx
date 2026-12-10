import { MakeTokenThesis } from "./make-token-thesis";
import { MarketConsensusCard } from "./market-consensus";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { SiteLayout, Feed } from "./thesis-ui";
import { QuoteStats, PriceChart, MarketError, ProviderCredit } from "./token-market";
import {
  getOnchainToken,
  listOnchainTheses,
  listFollowedOnchainTheses,
} from "@/lib/market.functions";
import { onchainSchema } from "@/lib/onchain-input";
import { marketRefresh } from "@/lib/market-display";
import { useSession } from "@/hooks/use-session";
import { Button } from "./ui/button";
export function OnchainMarketPage({ network, address }: { network: string; address: string }) {
  const [page, setPage] = useState(0);
  const { user, ready } = useSession();
  const ref = onchainSchema.safeParse({ network, address });
  const token = useQuery({
    queryKey: ["onchain-token", network, address],
    queryFn: () => getOnchainToken({ data: { network, address } }),
    enabled: ref.success,
    ...marketRefresh,
  });
  const feed = useQuery({
    queryKey: ["onchain-theses", network, address, page, user?.id],
    queryFn: () =>
      user
        ? listFollowedOnchainTheses({ data: { network, address, page } })
        : listOnchainTheses({ data: { network, address, page } }),
    enabled: ref.success && ready,
  });
  return (
    <SiteLayout>
      <section className="container-wide market-section">
        <span className="eyebrow">ON-CHAIN MARKET</span>
        {!ref.success ? (
          <h1>Invalid token address.</h1>
        ) : (
          <>
            <div className="market-toolbar">
              <h1>{token.data?.name ?? "TOKEN"}</h1>
              {token.data && <MakeTokenThesis token={token.data} />}
            </div>
            <p>
              {network} · {address}
            </p>
            {token.isPending ? (
              <p role="status">Loading market snapshot…</p>
            ) : token.isError ? (
              <MarketError
                message="Market snapshot is unavailable."
                retry={() => void token.refetch()}
              />
            ) : (
              <QuoteStats quote={token.data} />
            )}
            <PriceChart tokenId={`${network}:${address}`} onchain={ref.data} />
            <p className="quiet-copy">
              CoinGecko is the primary data source. Each quote and chart names its actual provider;
              backup data is labelled when used. Pool volume is not total global trading volume.
              Missing values stay unavailable. Newly launched tokens may have partial history.
            </p>
            <ProviderCredit />
            <MarketConsensusCard identity={{ kind: "onchain", onchain: ref.data }} />
            <section className="token-thesis-feed">
              <h2>THESES ON THIS TOKEN.</h2>
              <p className="quiet-copy">
                Publications explicitly linked to this network and contract when published.
              </p>
              {feed.isPending ? (
                <p role="status">Loading theses…</p>
              ) : feed.isError ? (
                <MarketError message="Could not load theses." retry={() => void feed.refetch()} />
              ) : (
                <>
                  <Feed
                    compact
                    embedded
                    theses={feed.data.theses}
                    kicker={user ? "FOLLOWING FIRST · NEWEST IN EACH GROUP" : "NEWEST FIRST"}
                    empty="No linked theses on this page yet."
                  />
                  <div className="market-toolbar">
                    <Button disabled={!page} onClick={() => setPage(page - 1)}>
                      Previous
                    </Button>
                    <Button disabled={!feed.data.hasMore} onClick={() => setPage(page + 1)}>
                      Next
                    </Button>
                  </div>
                </>
              )}
            </section>
          </>
        )}
      </section>
    </SiteLayout>
  );
}
