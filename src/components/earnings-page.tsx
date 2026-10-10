import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useSession } from "@/hooks/use-session";
import { readCreatorEarnings } from "@/lib/earnings/dashboard";
import { displayAmount } from "@/lib/wallet/networks";
import { SiteLayout } from "./thesis-ui";
import { Button } from "./ui/button";
import { CreatorEarningsDashboard } from "./creator-earnings-dashboard";

export function NetEarningsMetric({ userId }: { userId: string }) {
  const { user, ready } = useSession();
  const query = useQuery({
    queryKey: ["creator-earnings", userId, "all", 0],
    enabled: ready && user?.id === userId,
    queryFn: () => readCreatorEarnings({ data: { source: "all", page: 0 } }),
    refetchInterval: 30000,
  });
  if (!ready || user?.id !== userId) return null;
  return (
    <strong aria-live="polite">
      {query.isPending
        ? "Loading…"
        : query.isError || !query.data
          ? "Unavailable"
          : `${displayAmount(query.data.total_atomic, 6)} USDC`}
    </strong>
  );
}

export function EarningsPage() {
  const { user, ready } = useSession();
  return (
    <SiteLayout>
      <section className="container-wide earnings-page">
        <div className="earnings-heading">
          <div>
            <span className="eyebrow">YOUR THESIS ACCOUNT</span>
            <h1>Earnings</h1>
          </div>
          <Button variant="outline" asChild>
            <Link to="/profile">Back to profile</Link>
          </Button>
        </div>
        {!ready ? (
          <p role="status">Loading your account…</p>
        ) : !user ? (
          <section className="space-y-4">
            <p>Sign in to view your private earnings summary.</p>
            <Button asChild>
              <Link to="/auth" search={{ next: "/earnings" }}>
                Sign in
              </Link>
            </Button>
          </section>
        ) : (
          <>
            <p className="quiet-copy">
              Your net earnings from tips, Premium Theses and subscriptions.
            </p>
            <CreatorEarningsDashboard key={user.id} userId={user.id} />
            <p className="quiet-copy">
              Earnings are historical receipts. Your current spendable funds are shown in{" "}
              <Link className="inline-link" to="/wallet">
                Wallet
              </Link>
              .
            </p>
          </>
        )}
      </section>
    </SiteLayout>
  );
}
