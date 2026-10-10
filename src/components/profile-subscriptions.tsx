import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useSession } from "@/hooks/use-session";
import {
  subscriptionOverviewQuery,
  innerThesiansQuery,
  setSubscriptionPrice,
  subscriptionAmount,
  myMembershipQuery,
  cancelCreatorMembership,
} from "@/lib/subscriptions.functions";
import { displayAtomic } from "@/lib/research-price";
import { Button } from "./ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogTrigger,
} from "./ui/dialog";
import { ResearchCheckoutAction } from "./research-checkout";
import { Avatar } from "./thesis-ui";
import { RenewalConsent } from "./renewal-consent";
export function ProfileSubscriptionAction({ creatorId }: { creatorId: string }) {
  const { user, ready } = useSession();
  if (!ready) return null;
  return (
    <SubscriptionDialog
      key={`${creatorId}:${user?.id ?? "visitor"}`}
      creatorId={creatorId}
      owner={user?.id === creatorId}
    />
  );
}
function SubscriptionDialog({ creatorId, owner }: { creatorId: string; owner: boolean }) {
  const [open, setOpen] = useState(false);
  const overview = useQuery(subscriptionOverviewQuery(creatorId));
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline">{owner ? "Subscription settings" : "Subscribe"}</Button>
      </DialogTrigger>
      {open && (
        <DialogContent className="max-h-[85dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{owner ? "Subscription settings" : "Become an Inner Thesian"}</DialogTitle>
            <DialogDescription>
              {owner
                ? "Set your monthly subscription price in USDC."
                : "Inner Thesians can read this creator’s Free, Premium and Super theses while their subscription is active."}
            </DialogDescription>
          </DialogHeader>
          {overview.isPending ? (
            <p role="status">Loading subscription…</p>
          ) : overview.isError ? (
            <p role="alert">
              Could not load subscription details.{" "}
              <Button onClick={() => void overview.refetch()}>Retry</Button>
            </p>
          ) : owner ? (
            <PriceEditor creatorId={creatorId} current={overview.data.plan?.amount_atomic} />
          ) : (
            <>
              <p>
                {overview.data.plan
                  ? `${displayAtomic(overview.data.plan.amount_atomic)} USDC / month`
                  : "This creator has not set a subscription price yet."}
              </p>
              <SubscriberControls creatorId={creatorId} planId={overview.data.plan?.id} />
            </>
          )}
        </DialogContent>
      )}
    </Dialog>
  );
}
function PriceEditor({ creatorId, current }: { creatorId: string; current?: string | undefined }) {
  const client = useQueryClient();
  const [price, setPrice] = useState(current ? displayAtomic(current) : "");
  const [error, setError] = useState("");
  const [request, setRequest] = useState<{ id: string; price: string } | null>(null);
  const mutation = useMutation({
    mutationFn: (data: { requestId: string; price: string }) => setSubscriptionPrice({ data }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["subscription-overview", creatorId] });
      setRequest(null);
    },
    onError: () => setError("Could not save the price. Retry with the same price."),
  });
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        setError("");
        try {
          subscriptionAmount(price);
          const next = request?.price === price ? request : { id: crypto.randomUUID(), price };
          setRequest(next);
          mutation.mutate({ requestId: next.id, price });
        } catch (err) {
          setError(err instanceof Error ? err.message : "Enter a valid price.");
        }
      }}
    >
      <label htmlFor="monthly-subscription-price">Monthly price (USDC)</label>
      <input
        id="monthly-subscription-price"
        inputMode="decimal"
        value={price}
        disabled={mutation.isPending}
        onChange={(e) => {
          setPrice(e.target.value);
          setError("");
          mutation.reset();
        }}
        className="w-full rounded-md border bg-background p-3"
      />
      <p className="text-sm my-3">
        $0.10–$10,000. You receive 90%; THESIS receives 10%. Price changes apply to new
        subscriptions; existing subscribers retain their agreed price.
      </p>
      <p className="text-sm my-3">
        Saving a price applies to new subscriptions. Automatic renewals require separate
        authorization and are not enabled yet.
      </p>
      {error && <p role="alert">{error}</p>}
      {mutation.isSuccess && <p role="status">Subscription price saved.</p>}
      <Button type="submit" disabled={mutation.isPending}>
        {mutation.isPending ? "Saving…" : "Save subscription price"}
      </Button>
    </form>
  );
}
export function InnerThesiansCount({ creatorId }: { creatorId: string }) {
  const overview = useQuery(subscriptionOverviewQuery(creatorId));
  const [open, setOpen] = useState(false);
  const { user, ready } = useSession();
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button type="button" className="profile-social-stat">
          <strong>{overview.isSuccess ? overview.data.count : "—"}</strong> Inner Thesians
        </button>
      </DialogTrigger>
      {open && (
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Inner Thesians</DialogTitle>
            <DialogDescription>
              Only active subscribers can view this creator’s Inner Thesians list.
            </DialogDescription>
          </DialogHeader>
          {overview.isError && (
            <p role="alert">
              Could not load the count.{" "}
              <Button onClick={() => void overview.refetch()}>Retry</Button>
            </p>
          )}
          {!ready ? (
            <p>Loading account…</p>
          ) : !user ? (
            <p>Sign in with an active subscription to view this list.</p>
          ) : (
            <MemberList
              key={`${creatorId}:${user.id}`}
              creatorId={creatorId}
              viewerId={user.id}
              close={() => setOpen(false)}
            />
          )}
        </DialogContent>
      )}
    </Dialog>
  );
}
function MemberList({
  creatorId,
  viewerId,
  close,
}: {
  creatorId: string;
  viewerId: string;
  close: () => void;
}) {
  const [page, setPage] = useState(0);
  const result = useQuery({
    ...innerThesiansQuery(creatorId, viewerId, page),
    enabled: typeof window !== "undefined",
  });
  return (
    <div>
      {result.isPending || result.isFetching ? (
        <p role="status">Loading Inner Thesians…</p>
      ) : result.isError ? (
        <p role="alert">
          Only active Inner Thesians can view this list.{" "}
          <Button onClick={() => void result.refetch()}>Retry</Button>
        </p>
      ) : (
        <ul className="follow-list-people">
          {result.data.length ? (
            result.data.map((p) => (
              <li key={p.id}>
                <Link
                  className="follow-person"
                  to="/u/$username"
                  params={{ username: p.username }}
                  onClick={close}
                >
                  <Avatar name={p.display_name} src={p.avatar_url} />
                  <span>
                    <strong>{p.display_name}</strong>
                    <small>@{p.username}</small>
                  </span>
                </Link>
              </li>
            ))
          ) : (
            <li>No members on this page.</li>
          )}
        </ul>
      )}
      <div className="follow-list-pages">
        <Button
          variant="outline"
          disabled={!page || result.isFetching}
          onClick={() => setPage(page - 1)}
        >
          Previous
        </Button>
        <span>Page {page + 1}</span>
        <Button
          variant="outline"
          disabled={!result.isSuccess || result.data.length < 20 || result.isFetching}
          onClick={() => setPage(page + 1)}
        >
          Next
        </Button>
      </div>
    </div>
  );
}

function SubscriberControls({
  creatorId,
  planId,
}: {
  creatorId: string;
  planId: string | undefined;
}) {
  const { user, ready } = useSession();
  if (!ready) return <p>Loading account…</p>;
  if (!user)
    return planId ? (
      <ResearchCheckoutAction
        kind="subscription"
        targetId={planId}
        creatorId={creatorId}
        label="Subscribe"
      />
    ) : null;
  return (
    <MySubscription
      key={`${creatorId}:${user.id}`}
      creatorId={creatorId}
      viewerId={user.id}
      planId={planId}
    />
  );
}
function MySubscription({
  creatorId,
  viewerId,
  planId,
}: {
  creatorId: string;
  viewerId: string;
  planId: string | undefined;
}) {
  const client = useQueryClient();
  const membership = useQuery({
    ...myMembershipQuery(creatorId, viewerId),
    enabled: typeof window !== "undefined",
  });
  const cancel = useMutation({
    mutationFn: (id: string) => cancelCreatorMembership({ data: { id } }),
    onSuccess: async () => {
      await Promise.all(
        [
          "my-membership",
          "subscription-overview",
          "inner-thesians",
          "protected-thesis",
          "renewal-status",
        ].map((key) => client.invalidateQueries({ queryKey: [key] })),
      );
    },
  });
  if (membership.isPending) return <p role="status">Checking membership…</p>;
  if (membership.isError)
    return (
      <p role="alert">
        Could not load your membership.{" "}
        <Button onClick={() => void membership.refetch()}>Retry</Button>
      </p>
    );
  const current = membership.data;
  return (
    <>
      {current && current.status !== "cancelled" && (
        <>
          <p>
            {current.active
              ? "You are an Inner Thesian."
              : current.status === "pending"
                ? "Subscription payment pending. Verify it before paying again."
                : "Your paid membership has expired."}
          </p>
          {current.paidUntil && (
            <p>Paid access until {new Date(current.paidUntil).toLocaleDateString()}.</p>
          )}
          <p>
            Renewal status and permissions are shown below. Cancellation removes access immediately
            and does not refund a payment already sent.
          </p>
          <Button
            variant="outline"
            disabled={cancel.isPending}
            onClick={() => {
              if (
                window.confirm(
                  "Cancel now? Inner Thesians access ends immediately. Payments already sent are not automatically refunded.",
                )
              )
                cancel.mutate(current.id);
            }}
          >
            {cancel.isPending ? "Cancelling…" : "Cancel subscription"}
          </Button>
          {cancel.isError && <p role="alert">Could not cancel. Please retry.</p>}
        </>
      )}
      {planId && (!current || current.status === "cancelled" || current.status === "pending") && (
        <ResearchCheckoutAction
          kind="subscription"
          targetId={planId}
          creatorId={creatorId}
          resumeId={current?.status === "pending" ? current.id : undefined}
          label={current?.status === "pending" ? "Check subscription payment" : "Subscribe"}
        />
      )}
      {current && current.status !== "pending" && (
        <RenewalConsent
          key={`${current.id}:${viewerId}`}
          subscriptionId={current.id}
          viewerId={viewerId}
          active={current.active}
        />
      )}
    </>
  );
}
