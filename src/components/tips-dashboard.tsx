import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Button } from "./ui/button";
import { useSession } from "@/hooks/use-session";
import { readTipDashboard } from "@/lib/tips/dashboard";
import { displayAmount } from "@/lib/wallet/networks";

export function TipsDashboard({ userId }: { userId: string }) {
  const { user, ready } = useSession();
  const [direction, setDirection] = useState<"sent" | "received">("received"),
    [page, setPage] = useState(0);
  const query = useQuery({
    queryKey: ["tips-dashboard", userId, direction, page],
    enabled: ready && user?.id === userId,
    queryFn: () => readTipDashboard({ data: { direction, page } }),
    refetchInterval: 30000,
  });
  if (!ready || user?.id !== userId) return null;
  return (
    <section className="space-y-6" aria-label="Your tips dashboard">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2>TIPS</h2>
        <Button variant="outline" onClick={() => void query.refetch()} disabled={query.isFetching}>
          Refresh
        </Button>
      </div>
      <p className="quiet-copy">
        Confirmed Solana USDC tips only. Earnings are the actual creator amounts recorded on each
        receipt, sent directly to your wallet.
      </p>
      {query.isPending ? (
        <p role="status">Loading tips…</p>
      ) : query.isError ? (
        <div role="alert">
          <p>{query.error.message}</p>
          <Button onClick={() => void query.refetch()}>Try again</Button>
        </div>
      ) : query.data ? (
        <>
          <div className="research-metric-grid">
            <div>
              <span>Total tip earnings</span>
              <strong>{displayAmount(query.data.earned_atomic, 6)} USDC</strong>
            </div>
            <div>
              <span>Total tipped</span>
              <strong>{displayAmount(query.data.sent_atomic, 6)} USDC</strong>
            </div>
            <div>
              <span>Tips received</span>
              <strong>{query.data.received_count}</strong>
            </div>
            <div>
              <span>Tips sent</span>
              <strong>{query.data.sent_count}</strong>
            </div>
          </div>
          <div className="flex gap-3" aria-label="Tip history filters">
            {(["received", "sent"] as const).map((d) => (
              <Button
                key={d}
                variant={direction === d ? "default" : "outline"}
                aria-pressed={direction === d}
                onClick={() => {
                  setDirection(d);
                  setPage(0);
                }}
              >
                Tips {d}
              </Button>
            ))}
          </div>
          {!query.data.rows.length && <p>No confirmed tips {direction} yet.</p>}
          <ul className="space-y-4">
            {query.data.rows.slice(0, 20).map((row) => (
              <li key={row.id} className="space-y-2 border p-4">
                <div className="flex flex-wrap justify-between gap-2">
                  <strong>
                    {displayAmount(
                      direction === "received" ? row.creator_atomic : row.gross_atomic,
                      6,
                    )}{" "}
                    USDC
                  </strong>
                  <span>Confirmed · {new Date(row.verified_at).toLocaleDateString()}</span>
                </div>
                <p>
                  {direction === "received" ? "Your share" : "Publisher share"}:{" "}
                  {displayAmount(row.creator_atomic, 6)} USDC · THESIS:{" "}
                  {displayAmount(row.platform_atomic, 6)} USDC
                </p>
                <div className="flex flex-wrap gap-4">
                  {row.thesis_id ? (
                    <Link className="inline-link" to="/thesis/$id" params={{ id: row.thesis_id }}>
                      View thesis
                    </Link>
                  ) : (
                    <span>Profile tip</span>
                  )}
                  <a
                    className="inline-link"
                    href={`https://solscan.io/tx/${row.signature}`}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    View transaction
                  </a>
                </div>
              </li>
            ))}
          </ul>
          <div className="flex gap-3">
            <Button variant="outline" disabled={!page} onClick={() => setPage((p) => p - 1)}>
              Previous
            </Button>
            <span>Page {page + 1}</span>
            <Button
              variant="outline"
              disabled={query.data.rows.length <= 20}
              onClick={() => setPage((p) => p + 1)}
            >
              Next
            </Button>
          </div>
        </>
      ) : null}
    </section>
  );
}
