import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import bs58 from "bs58";
import { Button } from "./ui/button";
import { useEmbeddedWallet } from "./embedded-wallet-context";
import { WalletControl } from "./wallet-control";
import { useSession } from "@/hooks/use-session";
import {
  createResearchListing,
  editionOffers,
  finalizeCheckout,
  prepareCheckout,
  pendingCheckouts,
  readEdition,
  submitCheckout,
} from "@/lib/checkout.functions";
import { displayAtomic, priceAtomic } from "@/lib/solana-wallet";

type Offer = {
  id: string;
  amountAtomic: string;
  description: string;
  asset: { symbol: string; network: string; decimals: number } | null;
};
type Prepared = Awaited<ReturnType<typeof prepareCheckout>>;
type Pending = { intentId: string; signature: string };
const pendingKey = (userId: string) => `thesis-pending-checkout:${userId}`;
function readPending(userId: string): Pending[] {
  try {
    const data = JSON.parse(localStorage.getItem(pendingKey(userId)) ?? "[]") as unknown;
    return Array.isArray(data)
      ? data
          .filter(
            (p): p is Pending =>
              typeof p?.intentId === "string" && typeof p?.signature === "string",
          )
          .slice(-20)
      : [];
  } catch {
    return [];
  }
}
function remember(userId: string, p: Pending) {
  const next = readPending(userId).filter((v) => v.intentId !== p.intentId);
  localStorage.setItem(pendingKey(userId), JSON.stringify([...next, p].slice(-20)));
}
function forget(userId: string, id: string) {
  localStorage.setItem(
    pendingKey(userId),
    JSON.stringify(readPending(userId).filter((v) => v.intentId !== id)),
  );
}
export function ResearchCheckout({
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
  return (
    <section className="rounded-lg border p-5 my-6" aria-label="Research editions">
      <h2 className="font-semibold text-xl">Research editions</h2>
      <p className="quiet-copy my-2">
        The original thesis stays public. A purchase gives lifetime access to that edition; later
        editions are separate unless the creator grants an upgrade.
      </p>
      {user && <WalletControl key={user.id} userId={user.id} />}
      {user && <PurchaseRecovery key={user.id} userId={user.id} />}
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
            <Edition
              key={`${user?.id ?? "public"}:${v.id}`}
              version={v}
              userId={user?.id}
              enabled={offers.data.enabled}
            />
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
  enabled,
}: {
  version: { id: string; edition: number; change_summary: string; offers: Offer[] };
  userId?: string | undefined;
  enabled: boolean;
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
        version.offers.map((o) => (
          <Purchase key={o.id} offer={o} userId={userId} enabled={enabled} />
        ))
      )}
    </article>
  );
}
function Purchase({
  offer,
  userId,
  enabled,
}: {
  offer: Offer;
  userId?: string | undefined;
  enabled: boolean;
}) {
  const embedded = useEmbeddedWallet();
  const client = useQueryClient(),
    request = useRef<string | null>(null),
    lock = useRef(false);
  const [prepared, setPrepared] = useState<Prepared | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function run(action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Checkout failed.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <div className="my-3 rounded-md border p-4">
      <p>{offer.description}</p>
      <p className="font-semibold my-2">
        {offer.asset
          ? `${displayAtomic(offer.amountAtomic, offer.asset.decimals)} ${offer.asset.symbol}`
          : "Payment asset unavailable"}
      </p>
      {error && (
        <p role="alert" className="my-2">
          {error}
        </p>
      )}
      {!userId ? (
        <Button variant="outline" asChild>
          <Link to="/auth" search={{ next: "/profile" }}>
            Sign in to access research
          </Link>
        </Button>
      ) : !enabled ? (
        <p className="quiet-copy">Purchases are not enabled yet.</p>
      ) : !offer.asset || offer.asset.network !== "solana" ? (
        <p className="quiet-copy">This payment network is not available for checkout yet.</p>
      ) : prepared ? (
        <>
          <p className="quiet-copy">
            Confirm {displayAtomic(prepared.grossAtomic)} {prepared.asset} from{" "}
            {prepared.wallet.slice(0, 6)}…{prepared.wallet.slice(-6)}. Estimated Solana fee and
            account rent: {displayAtomic(String(prepared.estimatedNetworkLamports), 9)} SOL,
            separate from the research price.
          </p>
          <Button
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const { provider, wallet } = await embedded.prove();
                if (wallet !== prepared.wallet)
                  throw new Error("Use the wallet that prepared this checkout.");
                const { Transaction } = await import("@solana/web3.js");
                const bytes = Uint8Array.from(atob(prepared.transaction), (c) => c.charCodeAt(0));
                const signed = await provider.signTransaction(Transaction.from(bytes));
                if (provider.publicKey?.toBase58() !== wallet || !signed.signature)
                  throw new Error("Wallet changed before submission.");
                const signature = bs58.encode(signed.signature);
                remember(userId, { intentId: prepared.intentId, signature });
                const tx = signed.serialize().toString("base64");
                await submitCheckout({ data: { intentId: prepared.intentId, transaction: tx } });
                setPrepared(null);
                await client.invalidateQueries({ queryKey: ["pending-checkout", userId] });
              })
            }
          >
            {busy ? "Submitting…" : "Sign purchase"}
          </Button>
          <Button
            className="ml-2"
            variant="outline"
            disabled={busy}
            onClick={() => setPrepared(null)}
          >
            Cancel
          </Button>
        </>
      ) : (
        <Button
          disabled={
            busy || !embedded.ready || !embedded.address || offer.asset?.network !== "solana"
          }
          onClick={() =>
            void run(async () => {
              const { wallet } = await embedded.prove();
              request.current ??= crypto.randomUUID();
              const p = await prepareCheckout({
                data: { offerId: offer.id, requestId: request.current },
              });
              if (p.wallet !== wallet)
                throw new Error("Wallet differs from the verified checkout wallet.");
              setPrepared(p);
            })
          }
        >
          {busy ? "Preparing…" : "Review purchase"}
        </Button>
      )}
    </div>
  );
}
function PurchaseRecovery({ userId }: { userId: string }) {
  const client = useQueryClient(),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  const pending = useQuery({
    queryKey: ["pending-checkout", userId],
    queryFn: async () => {
      const saved = await pendingCheckouts();
      const local = readPending(userId);
      return [
        ...saved,
        ...local.filter(
          (p) => !saved.some((s) => s.intentId === p.intentId && s.signature === p.signature),
        ),
      ];
    },
    gcTime: 0,
  });
  if (!pending.data?.length) return null;
  return (
    <div className="border rounded-md p-3 my-4">
      <h3 className="font-semibold">Pending purchases</h3>
      <p className="quiet-copy">
        Access appears after the transaction is finalized and verified. Check a pending payment
        before paying again.
      </p>
      {pending.data.map((p) => (
        <div key={`${p.intentId}:${p.signature}`} className="mt-3">
          <p className="break-all text-xs">{p.signature}</p>
          <Button
            variant="outline"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setMessage("");
              try {
                await finalizeCheckout({ data: p });
                forget(userId, p.intentId);
                await client.invalidateQueries({ queryKey: ["edition-access", userId] });
                await pending.refetch();
                setMessage("Purchase verified. Your edition is unlocked.");
              } catch (e) {
                setMessage(
                  e instanceof Error ? e.message : "Not finalized yet. Check again shortly.",
                );
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? "Checking…" : "Check transaction"}
          </Button>
        </div>
      ))}
      {message && <p role="status">{message}</p>}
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
        This adds an immutable premium edition. Payments remain unavailable until checkout is
        enabled. Creator share: 90%; THESIS: 10%.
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
          Price in USDC (Solana)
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
