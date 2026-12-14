import { PageHero } from "./page-hero";
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BriefcaseBusiness, FlaskConical, LockKeyhole, Pencil, Trash2 } from "lucide-react";
import { useSession } from "@/hooks/use-session";
import type { ResearchRequestDraft as Draft } from "@/lib/research-hub-db";
import { researchRequestInput, researchRewardPreview } from "@/lib/research-hub-input";
import {
  deleteResearchRequest,
  listResearchRequests,
  saveResearchRequest,
} from "@/lib/research-hub.functions";
import { displayAtomic } from "@/lib/research-price";
import { SiteLayout } from "./thesis-ui";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "./ui/dialog";

import { FundedBounties, MyResearchSubmissions } from "./research-bounties";

import { BountyFundingControls } from "./research-funding";
import { ResearchExpiry } from "./research-expiry";

type Kind = Draft["kind"];

export function ResearchHub() {
  const { user, ready } = useSession();
  return (
    <SiteLayout>
      <div className="container-wide research-hub">
        <PageHero as="header" className="research-hub-header">
          <div>
            <span className="eyebrow">RESEARCH, WITH PURPOSE</span>
            <h1>
              RESEARCH HUB<span className="punctuation">.</span>
            </h1>
            <p>Commission a researcher. Put a question to the community.</p>
          </div>
        </PageHero>
        {!ready ? (
          <p role="status">Loading your account…</p>
        ) : user ? (
          <AccountHub key={user.id} userId={user.id} />
        ) : (
          <>
            <div className="research-hub-empty">
              <LockKeyhole aria-hidden="true" />
              <h2>Prepare your next research request</h2>
              <p>Sign in to draft a commission or a multi-winner bounty.</p>
              <Button asChild>
                <Link to="/auth" search={{ next: "/research" }}>
                  Sign in
                </Link>
              </Button>
            </div>
            <FundedBounties />
            <FundingNotice />
          </>
        )}
      </div>
    </SiteLayout>
  );
}
function FundingNotice() {
  return (
    <p className="research-hub-notice">
      <LockKeyhole size={16} aria-hidden="true" />
      Drafts are private. Review the network and funding terms before signing. Bounty funding
      currently uses devnet test funds; mainnet funding is not enabled.
    </p>
  );
}
function AccountHub({ userId }: { userId: string }) {
  const [page, setPage] = useState(0);
  const [editor, setEditor] = useState<Draft | Kind | null>(null);
  const [kind, setKind] = useState<Kind | "all">("all");
  const [tab, setTab] = useState<"browse" | "requests" | "submissions">("requests");
  const [deleting, setDeleting] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const client = useQueryClient();
  const query = useQuery({
    queryKey: ["research-request-drafts", userId, page],
    queryFn: () => listResearchRequests({ data: { page } }),
  });
  async function refresh() {
    await client.invalidateQueries({ queryKey: ["research-request-drafts", userId] });
  }
  async function remove() {
    if (!deleting || busy) return;
    setBusy(true);
    setError("");
    try {
      await deleteResearchRequest({ data: { id: deleting.id, revision: deleting.revision } });
      setDeleting(null);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not delete the draft.");
    } finally {
      setBusy(false);
    }
  }
  const items = (query.data?.items ?? []).filter((draft) => kind === "all" || draft.kind === kind);
  return (
    <>
      <div className="research-hub-actions">
        <Button onClick={() => setEditor("commission")}>
          <BriefcaseBusiness size={16} />
          Commission research
        </Button>
        <Button
          className="research-bounty-action"
          variant="outline"
          onClick={() => setEditor("bounty")}
        >
          <FlaskConical size={16} />
          Create bounty
        </Button>
      </div>
      <FundingNotice />
      <div className="research-hub-tabs" role="group" aria-label="Research sections">
        {(
          [
            ["browse", "Browse"],
            ["requests", "My requests"],
            ["submissions", "My submissions"],
          ] as const
        ).map(([value, label]) => (
          <Button
            key={value}
            variant={tab === value ? "default" : "ghost"}
            aria-pressed={tab === value}
            onClick={() => setTab(value)}
          >
            {label}
          </Button>
        ))}
      </div>
      {tab === "browse" ? (
        <FundedBounties />
      ) : tab === "submissions" ? (
        <MyResearchSubmissions />
      ) : (
        <>
          <label className="research-hub-filter">
            Request type
            <select value={kind} onChange={(event) => setKind(event.target.value as Kind | "all")}>
              <option value="all">All requests</option>
              <option value="commission">Commissions</option>
              <option value="bounty">Bounties</option>
            </select>
          </label>
          {query.isPending ? (
            <p role="status">Loading requests…</p>
          ) : query.isError ? (
            <div role="alert">
              <p>{query.error.message}</p>
              <Button variant="outline" onClick={() => void query.refetch()}>
                Retry
              </Button>
            </div>
          ) : items.length ? (
            <div className="research-hub-grid">
              {items.map((draft) => (
                <article className="research-request-card" key={draft.id}>
                  <div className="research-request-meta">
                    <span>{draft.kind === "bounty" ? "BOUNTY" : "COMMISSION"}</span>
                    <span>{draft.kind === "bounty" ? "YOUR REQUEST" : "PRIVATE DRAFT"}</span>
                  </div>
                  <ResearchExpiry deadline={draft.deadline} />
                  <h2>{draft.title}</h2>
                  <p>{draft.brief}</p>
                  <dl>
                    <div>
                      <dt>Budget</dt>
                      <dd>{displayAtomic(String(draft.budget_atomic))} USDC</dd>
                    </div>
                    <div>
                      <dt>{draft.kind === "bounty" ? "Intended winners" : "Researchers"}</dt>
                      <dd>{draft.winner_count}</dd>
                    </div>
                    <div>
                      <dt>Deadline</dt>
                      <dd>{new Date(draft.deadline).toLocaleDateString()}</dd>
                    </div>
                    <div>
                      <dt>Result</dt>
                      <dd>
                        {draft.result_visibility === "public"
                          ? "Public research"
                          : "Private research"}
                      </dd>
                    </div>
                  </dl>
                  {draft.topic && <span className="research-request-topic">{draft.topic}</span>}
                  {draft.kind === "bounty" ? (
                    <BountyFundingControls
                      draft={draft}
                      edit={() => setEditor(draft)}
                      remove={() => {
                        setError("");
                        setDeleting(draft);
                      }}
                    />
                  ) : (
                    <div className="research-hub-actions">
                      <Button variant="outline" onClick={() => setEditor(draft)}>
                        <Pencil size={14} />
                        Edit
                      </Button>
                      <Button
                        variant="ghost"
                        aria-label={`Delete draft: ${draft.title}`}
                        onClick={() => {
                          setError("");
                          setDeleting(draft);
                        }}
                      >
                        <Trash2 size={14} />
                        Delete
                      </Button>
                    </div>
                  )}
                </article>
              ))}
            </div>
          ) : (
            <div className="research-hub-empty">
              <h2>No {kind === "all" ? "research" : kind} drafts</h2>
              <p>Create a brief to get started.</p>
            </div>
          )}
          <div className="research-hub-actions">
            <Button
              variant="outline"
              disabled={page === 0 || query.isFetching}
              onClick={() => setPage((value) => value - 1)}
            >
              Previous
            </Button>
            <span>Page {page + 1}</span>
            <Button
              variant="outline"
              disabled={!query.data?.hasMore || query.isFetching}
              onClick={() => setPage((value) => value + 1)}
            >
              Next
            </Button>
          </div>
        </>
      )}
      {editor && (
        <RequestEditor
          key={typeof editor === "string" ? editor : editor.id}
          draft={typeof editor === "string" ? undefined : editor}
          kind={typeof editor === "string" ? editor : editor.kind}
          close={() => setEditor(null)}
          saved={refresh}
        />
      )}
      <Dialog
        open={!!deleting}
        onOpenChange={(open) => {
          if (!open && !busy) setDeleting(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete this draft?</DialogTitle>
            <DialogDescription>This removes your unpublished research request.</DialogDescription>
          </DialogHeader>
          {error && <p role="alert">{error}</p>}
          <div className="research-hub-actions">
            <Button variant="outline" disabled={busy} onClick={() => setDeleting(null)}>
              Keep draft
            </Button>
            <Button disabled={busy} onClick={() => void remove()}>
              {busy ? "Deleting…" : "Delete draft"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
function localDate(value: string) {
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
function RequestEditor({
  draft,
  kind,
  close,
  saved,
}: {
  draft?: Draft | undefined;
  kind: Kind;
  close: () => void;
  saved: () => Promise<void>;
}) {
  const [id] = useState(() => draft?.id ?? crypto.randomUUID());
  const [budget, setBudget] = useState(draft ? displayAtomic(String(draft.budget_atomic)) : "100");
  const [winners, setWinners] = useState(draft?.winner_count ?? 1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  let preview: ReturnType<typeof researchRewardPreview> | null = null;
  try {
    preview = researchRewardPreview(budget, winners);
  } catch {
    /* Field validation runs on save. */
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogContent className="research-request-dialog">
        <DialogHeader>
          <DialogTitle>
            {draft ? "Edit" : "Draft"} {kind === "bounty" ? "bounty" : "commission"}
          </DialogTitle>
          <DialogDescription>Save a private brief. No funds are moved.</DialogDescription>
        </DialogHeader>
        <form
          className="research-request-form"
          onSubmit={async (event) => {
            event.preventDefault();
            if (busy) return;
            setError("");
            const form = new FormData(event.currentTarget);
            const deadline = new Date(String(form.get("deadline")));
            const input = researchRequestInput.safeParse({
              id,
              revision: draft?.revision ?? 0,
              kind,
              title: form.get("title"),
              brief: form.get("brief"),
              deliverables: form.get("deliverables"),
              judging_criteria: form.get("judging_criteria"),
              topic: form.get("topic"),
              budget,
              winner_count: winners,
              deadline: Number.isFinite(deadline.getTime()) ? deadline.toISOString() : "",
              result_visibility: form.get("result_visibility"),
            });
            if (!input.success) {
              setError(input.error.issues[0]?.message ?? "Check the request fields.");
              return;
            }
            setBusy(true);
            try {
              await saveResearchRequest({ data: input.data });
              close();
              await saved();
            } catch (e) {
              setError(e instanceof Error ? e.message : "Could not save the draft.");
            } finally {
              setBusy(false);
            }
          }}
        >
          <fieldset disabled={busy}>
            <label>
              Research title
              <input name="title" required maxLength={160} defaultValue={draft?.title} />
            </label>
            <label>
              Brief
              <textarea
                name="brief"
                required
                maxLength={6000}
                rows={4}
                defaultValue={draft?.brief}
              />
            </label>
            <label>
              Deliverables
              <textarea
                name="deliverables"
                required
                maxLength={3000}
                rows={3}
                defaultValue={draft?.deliverables}
              />
            </label>
            <label>
              {kind === "bounty" ? "Judging criteria" : "Acceptance criteria"}
              <textarea
                name="judging_criteria"
                required
                maxLength={3000}
                rows={3}
                defaultValue={draft?.judging_criteria}
              />
            </label>
            <div className="research-request-fields">
              <label>
                Topic / token
                <input
                  name="topic"
                  maxLength={80}
                  defaultValue={draft?.topic}
                  placeholder="e.g. Solana, $JUP"
                />
              </label>
              <label>
                Budget (USDC)
                <input
                  inputMode="decimal"
                  value={budget}
                  maxLength={20}
                  onChange={(event) => setBudget(event.target.value)}
                  required
                />
              </label>
              {kind === "bounty" && (
                <label>
                  Intended number of winners
                  <input
                    type="number"
                    min={1}
                    max={50}
                    step={1}
                    required
                    value={winners}
                    onChange={(event) => setWinners(Number(event.target.value))}
                  />
                </label>
              )}
              <label>
                Deadline (your local time)
                <input
                  name="deadline"
                  type="datetime-local"
                  required
                  defaultValue={draft ? localDate(draft.deadline) : ""}
                />
              </label>
              <label>
                Completed research
                <select
                  name="result_visibility"
                  defaultValue={draft?.result_visibility ?? "public"}
                >
                  <option value="public">Public</option>
                  <option value="private">Private to requester</option>
                </select>
              </label>
            </div>
            {preview && (
              <div className="research-reward-preview">
                <strong>Mainnet reward proposal · 1% fee, max 0.10 USDC total</strong>
                <p>
                  {displayAtomic(preview.net)} USDC for researchers ·{" "}
                  {displayAtomic(preview.platform)} USDC for THESIS
                </p>
                {kind === "bounty" && (
                  <>
                    <p>
                      {winners} equal reward slots, with any rounding remainder assigned in slot
                      order.
                    </p>
                    <ol>
                      {preview.rewards.map((reward, index) => (
                        <li key={index}>
                          Winner {index + 1}: {displayAtomic(reward)} USDC
                        </li>
                      ))}
                    </ol>
                  </>
                )}
                <small>
                  Proposed mainnet policy, not active yet. Current devnet funding retains its
                  separate 2% terms. Unused slots are refunded after review and disputes close.
                </small>
              </div>
            )}
          </fieldset>
          {error && <p role="alert">{error}</p>}
          <div className="research-hub-actions">
            <Button disabled={busy}>{busy ? "Saving…" : "Save draft"}</Button>
            <Button type="button" variant="outline" disabled={busy} onClick={close}>
              Cancel
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
