import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Button } from "./ui/button";
import { useSession } from "@/hooks/use-session";
import {
  createResearchListing,
  editionOffers,
  readEdition,
} from "@/lib/research-editions.functions";
import { displayAtomic, priceAtomic } from "@/lib/research-price";

type Offer = {
  id: string;
  amountAtomic: string;
  description: string;
  asset: { symbol: string; network: string; decimals: number } | null;
};
export function ResearchEditions({
  thesisId,
  authorId,
}: {
  thesisId: string;
  authorId?: string | null | undefined;
}) {
  const { user } = useSession();
  const offers = useQuery({
    queryKey: ["edition-offers", thesisId],
    queryFn: () => editionOffers({ data: { thesisId } }),
  });
  const own = !!user && user.id === authorId;
  if (offers.isSuccess && !offers.data?.editions.length)
    return own ? (
      <div className="edition-publish-action">
        <NewEdition key={user.id} thesisId={thesisId} />
      </div>
    ) : null;
  return (
    <section className="rounded-lg border p-5 my-6" aria-label="Research editions">
      <h2 className="font-semibold text-xl">Research editions</h2>
      <p className="quiet-copy my-2">
        The original thesis stays public. A purchase gives lifetime access to that edition; later
        editions are separate unless the creator grants an upgrade.
      </p>
      {offers.isPending ? (
        <p>Loading editions…</p>
      ) : offers.isError ? (
        <>
          <p role="alert">Could not load editions.</p>
          <Button variant="outline" onClick={() => void offers.refetch()}>
            Retry
          </Button>
        </>
      ) : (
        <>
          {!offers.data?.editions.length && (
            <p className="quiet-copy">No premium editions published yet.</p>
          )}
          {offers.data?.editions.map((v) => (
            <Edition key={`${user?.id ?? "public"}:${v.id}`} version={v} userId={user?.id} />
          ))}
        </>
      )}
      {user && user.id === authorId && <NewEdition key={user!.id} thesisId={thesisId} />}
    </section>
  );
}
function Edition({
  version,
  userId,
}: {
  version: { id: string; edition: number; change_summary: string; offers: Offer[] };
  userId?: string | undefined;
}) {
  const access = useQuery({
    queryKey: ["edition-access", userId, version.id],
    queryFn: () => readEdition({ data: { versionId: version.id } }),
    enabled: !!userId,
    gcTime: 0,
    retry: false,
  });
  return (
    <article className="border-t py-4">
      <h3 className="font-semibold">Edition {version.edition}</h3>
      <p>{version.change_summary}</p>
      {access.data ? (
        <div className="whitespace-pre-wrap break-words my-3">{access.data.content}</div>
      ) : access.isError ? (
        <p role="alert">
          Could not check access. <button onClick={() => void access.refetch()}>Retry</button>
        </p>
      ) : userId && access.isPending ? (
        <p>Checking access…</p>
      ) : (
        version.offers.map((o) => <Purchase key={o.id} offer={o} userId={userId} />)
      )}
    </article>
  );
}
function Purchase({ offer, userId }: { offer: Offer; userId?: string | undefined }) {
  return (
    <div className="my-3 rounded-md border p-4">
      <p>{offer.description}</p>
      <p className="font-semibold my-2">
        {offer.asset
          ? `${displayAtomic(offer.amountAtomic, offer.asset.decimals)} ${offer.asset.symbol}`
          : "Payment asset unavailable"}
      </p>
      {!userId ? (
        <Button variant="outline" asChild>
          <Link to="/auth" search={{ next: "/profile" }}>
            Sign in to access research
          </Link>
        </Button>
      ) : (
        <p className="quiet-copy">Purchases are currently unavailable.</p>
      )}
    </div>
  );
}
function NewEdition({ thesisId }: { thesisId: string }) {
  const client = useQueryClient(),
    attempt = useRef<{ versionId: string; offerId: string } | null>(null),
    lock = useRef(false);
  const [open, setOpen] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  if (!open)
    return (
      <Button className="mt-3" variant="outline" onClick={() => setOpen(true)}>
        Publish a premium edition
      </Button>
    );
  return (
    <form
      className="border-t pt-4"
      onSubmit={async (e) => {
        e.preventDefault();
        if (lock.current) return;
        lock.current = true;
        setBusy(true);
        setError("");
        const f = new FormData(e.currentTarget);
        try {
          attempt.current ??= { versionId: crypto.randomUUID(), offerId: crypto.randomUUID() };
          await createResearchListing({
            data: {
              ...attempt.current,
              thesisId,
              summary: String(f.get("summary")),
              description: String(f.get("description")),
              content: String(f.get("content")),
              amountAtomic: priceAtomic(String(f.get("price"))),
            },
          });
          await client.invalidateQueries({ queryKey: ["edition-offers", thesisId] });
          attempt.current = null;
          setOpen(false);
        } catch (err) {
          setError(err instanceof Error ? err.message : "Could not publish edition.");
        } finally {
          lock.current = false;
          setBusy(false);
        }
      }}
    >
      <p className="quiet-copy mb-3">
        This adds an immutable premium edition. Payments are currently unavailable. Creator share:
        the purchase total less a 1% THESIS fee, capped at 0.10 USDC.
      </p>
      <fieldset disabled={busy} className="grid gap-3">
        <label>
          Edition summary
          <input
            className="w-full border rounded p-2 bg-transparent"
            name="summary"
            maxLength={1000}
            required
          />
        </label>
        <label>
          Public offer description
          <input
            className="w-full border rounded p-2 bg-transparent"
            name="description"
            maxLength={1000}
            required
          />
        </label>
        <label>
          Private research content
          <textarea
            className="w-full border rounded p-2 bg-transparent"
            name="content"
            minLength={40}
            maxLength={50000}
            rows={8}
            required
          />
        </label>
        <label>
          Price in USDC
          <input
            className="w-full border rounded p-2 bg-transparent"
            name="price"
            inputMode="decimal"
            placeholder="10.00"
            required
          />
        </label>
        <div className="flex flex-wrap gap-2">
          <Button type="submit">{busy ? "Publishing…" : "Publish edition"}</Button>
          <Button type="button" variant="outline" onClick={() => setOpen(false)}>
            Cancel
          </Button>
        </div>
      </fieldset>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}
