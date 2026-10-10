import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useSession } from "@/hooks/use-session";
import { readCreatorEarnings, type EarningsSource } from "@/lib/earnings/dashboard";
import { displayAmount } from "@/lib/wallet/networks";
import { Button } from "./ui/button";
const labels = {
  all: "All earnings",
  tips: "Tips",
  premium: "Premium Theses",
  subscriptions: "Subscriptions",
};
export function CreatorEarningsDashboard({ userId }: { userId: string }) {
  const { user, ready } = useSession();
  const [source, setSource] = useState<EarningsSource>("all");
  const [page, setPage] = useState(0);
  const query = useQuery({
    queryKey: ["creator-earnings", userId, source, page],
    enabled: ready && user?.id === userId,
    queryFn: () => readCreatorEarnings({ data: { source, page } }),
    refetchInterval: 30000,
  });
  if (!ready || user?.id !== userId) return null;
  return (
    <section className="space-y-6" aria-label="Your net earnings">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2>NET EARNINGS</h2>
        <Button variant="outline" disabled={query.isFetching} onClick={() => void query.refetch()}>
          Refresh
        </Button>
      </div>
      <p className="quiet-copy">
        Your confirmed USDC earnings, after THESIS fees. Payments are sent directly to your wallet.
      </p>
      {query.isPending ? (
        <p role="status">Loading earnings…</p>
      ) : query.isError ? (
        <div role="alert">
          <p>{query.error.message}</p>
          <Button onClick={() => void query.refetch()}>Try again</Button>
        </div>
      ) : query.data ? (
        <>
          <div className="research-metric-grid">
            {(
              [
                ["Total net earnings", query.data.total_atomic],
                ["Tips", query.data.tips_atomic],
                ["Premium Theses", query.data.premium_atomic],
                ["Subscriptions", query.data.subscriptions_atomic],
              ] as const
            ).map(([label, amount]) => (
              <div key={label}>
                <span>{label}</span>
                <strong>{displayAmount(amount, 6)} USDC</strong>
              </div>
            ))}
          </div>
          <h3>Transaction history</h3>
          <div className="flex flex-wrap gap-3" aria-label="Earnings filters">
            {(Object.keys(labels) as EarningsSource[]).map((value) => (
              <Button
                key={value}
                variant={source === value ? "default" : "outline"}
                aria-pressed={source === value}
                onClick={() => {
                  setSource(value);
                  setPage(0);
                }}
              >
                {labels[value]}
              </Button>
            ))}
          </div>
          {!query.data.rows.length && <p>No confirmed earnings in this view yet.</p>}
          <ul className="space-y-4">
            {query.data.rows.slice(0, 20).map((row) => (
              <li key={row.id} className="space-y-2 border p-4">
                <div className="flex flex-wrap justify-between gap-2">
                  <strong>{displayAmount(row.net_atomic, 6)} USDC</strong>
                  <span>{labels[row.source]}</span>
                </div>
                <p>Confirmed · {new Date(row.received_at).toLocaleDateString()}</p>
                <div className="flex flex-wrap gap-4">
                  {row.thesis_id && (
                    <Link className="inline-link" to="/thesis/$id" params={{ id: row.thesis_id }}>
                      View thesis
                    </Link>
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
          <div className="flex flex-wrap items-center gap-3">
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
