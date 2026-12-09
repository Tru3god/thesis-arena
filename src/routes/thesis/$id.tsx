import { ThesisAnchor } from "@/components/thesis-anchor";
import { ResearchCheckoutAction } from "@/components/research-checkout";
import { ProfileSubscriptionAction } from "@/components/profile-subscriptions";
import { protectedThesisQuery } from "@/lib/protected-thesis.functions";
import { displayAtomic } from "@/lib/research-price";
import { ResearchEditions } from "@/components/research-editions";
import { useThesisView } from "@/hooks/use-thesis-view";
import { ThesisViewCount } from "@/components/thesis-view-count";
import { ThesisTip } from "@/components/thesis-tip";
import { useTheme } from "@/components/theme-provider";
import { resolveShareCardTheme } from "@/lib/share-card-theme";
import { ThesisShareCard } from "@/components/thesis-share-card";
import { drawThesisShareCard } from "@/lib/thesis-share-card";
import { loadBrandLogo } from "@/lib/brand";
import { ThesisImages } from "@/components/thesis-images";
import { ThesisTokenLink } from "@/components/thesis-token-link";
import { ThesisMarketTracking } from "@/components/thesis-market-tracking";
import {
  createFileRoute,
  Link,
  notFound,
  useRouter,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import { useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  Copy,
  Download,
  MessageCircle,
  Share2,
  ThumbsDown,
  ThumbsUp,
} from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Avatar, DemoNotice, PositionBadge, SiteLayout } from "@/components/thesis-ui";
import { PublishedThesisCard } from "@/components/published-thesis-card";
import {
  evidenceHost,
  evidenceLinks,
  formatDate,
  formatTimestamp,
  readTheses,
  updateThesis,
} from "@/lib/theses";
import { refreshThesisData } from "@/lib/refresh-thesis-data";
import { thesisDetailQuery, type ThesisDetail } from "@/lib/thesis-db.functions";
import { useLocalDetail } from "@/components/local-thesis-detail";
import { supabase } from "@/integrations/supabase/client";
import { ProtectedSettlementPanel } from "@/components/protected-settlement-panel";
import { ResolutionPanel } from "@/components/resolution-panel";
import { SaveThesisButton } from "@/components/save-thesis-button";
import { useSession } from "@/hooks/use-session";

export const Route = createFileRoute("/thesis/$id")({
  loader: async ({
    context,
    params,
  }): Promise<{
    headline: string;
    ticker: string;
    position: string;
    author: string;
    local?: boolean;
  }> => {
    const local =
      params.id.startsWith("local-") ||
      (typeof window !== "undefined" && readTheses().some((t) => t.local && t.id === params.id));
    if (local)
      return {
        headline: "Local demo thesis",
        ticker: "DEMO",
        position: "Bullish",
        author: "you",
        local: true,
      };
    const detail = await context.queryClient.ensureQueryData(thesisDetailQuery(params.id));
    if (!detail) {
      // Legacy demos used bare UUID URLs. Hydrate and look in this browser only.
      if (z.string().uuid().safeParse(params.id).success)
        return {
          headline: "Local demo thesis",
          ticker: "DEMO",
          position: "Bullish",
          author: "you",
          local: true,
        };
      throw notFound();
    }
    return {
      headline: detail.thesis.headline,
      ticker: detail.thesis.ticker,
      position: detail.thesis.position,
      author: detail.thesis.handle,
    };
  },
  head: ({ loaderData }) => {
    if (loaderData?.local)
      return {
        meta: [
          { title: "Local demo — THESIS" },
          { name: "description", content: "A thesis demonstration saved only in this browser." },
          { name: "robots", content: "noindex" },
        ],
      };
    const title = loaderData
      ? `${loaderData.ticker} ${loaderData.position.toLowerCase()}: ${loaderData.headline} — THESIS`
      : "Thesis — THESIS";
    const desc = loaderData
      ? `A ${loaderData.position.toLowerCase()} ${loaderData.ticker} thesis by @${loaderData.author}. Read the reasoning, the record and the debate.`
      : "Read a crypto thesis, its reasoning, and the debate around it.";
    return {
      meta: [
        { title },
        { name: "description", content: desc },
        { property: "og:title", content: title },
        { property: "og:description", content: desc },
        { property: "og:type", content: "article" },
        { name: "twitter:card", content: "summary_large_image" },
      ],
    };
  },
  pendingMs: 300,
  pendingComponent: DetailSkeleton,
  errorComponent: DetailError,
  notFoundComponent: DetailNotFound,
  component: DetailPage,
});

function DetailSkeleton() {
  return (
    <SiteLayout>
      <div className="container-wide detail-page" aria-busy="true">
        <div className="detail-grid">
          <div className="detail-main">
            <div className="skeleton skeleton-tag" />
            <div className="skeleton skeleton-title" />
            <div className="skeleton skeleton-title short" />
            <div className="skeleton skeleton-line" />
            <div className="skeleton skeleton-line" />
            <div className="skeleton skeleton-line short" />
            <p className="quiet-copy">Loading thesis…</p>
          </div>
        </div>
      </div>
    </SiteLayout>
  );
}
function DetailError({ error, reset }: ErrorComponentProps) {
  const router = useRouter();
  return (
    <SiteLayout>
      <div className="container-wide not-found">
        <span className="eyebrow">SOMETHING WENT WRONG</span>
        <h1>COULDN’T LOAD THIS THESIS.</h1>
        <p>{(error instanceof Error && error.message) || "Please try again in a moment."}</p>
        <div className="auth-actions">
          <Button
            onClick={() => {
              router.invalidate();
              reset();
            }}
          >
            Try again
          </Button>
          <Button asChild variant="outline">
            <Link to="/explore">Explore theses</Link>
          </Button>
        </div>
      </div>
    </SiteLayout>
  );
}
function DetailNotFound() {
  return (
    <SiteLayout>
      <div className="container-wide not-found">
        <span className="eyebrow">404</span>
        <h1>THESIS NOT FOUND.</h1>
        <p>This link doesn’t match any published thesis. It may have been mistyped.</p>
        <Button asChild>
          <Link to="/explore">Explore theses</Link>
        </Button>
      </div>
    </SiteLayout>
  );
}

function DetailPage() {
  const metadata = Route.useLoaderData();
  return metadata.local ? <LocalDetail /> : <SharedDetail />;
}
function LocalDetail() {
  const { id } = Route.useParams();
  const { data, ready, reload } = useLocalDetail(id);
  if (!ready) return <DetailSkeleton />;
  if (!data) return <DetailNotFound />;
  return <Detail key={data.thesis.id} data={data} onLocalChange={reload} />;
}
function SharedDetail() {
  const { id } = Route.useParams();
  const { data } = useSuspenseQuery(thesisDetailQuery(id));
  return data ? (
    <Detail key={data.thesis.uuid ?? data.thesis.id} data={data} />
  ) : (
    <DetailNotFound />
  );
}
function Detail({ data, onLocalChange }: { data: ThesisDetail; onLocalChange?: () => void }) {
  const { preference, resolved } = useTheme();
  const { id } = Route.useParams();
  const queryClient = useQueryClient();
  const { user, profile, ready } = useSession();
  const [copied, setCopied] = useState(false);
  const [comment, setComment] = useState("");
  const [update, setUpdate] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [formError, setFormError] = useState("");
  const [shareUrl, setShareUrl] = useState("");
  const writeLock = useRef(false);
  const commentAttempt = useRef<{ id: string; text: string } | null>(null);
  const updateAttempt = useRef<{ id: string; text: string } | null>(null);
  const commentRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => setShareUrl(window.location.origin + window.location.pathname), [id]);

  const thesisUuid = data?.thesis.uuid;
  const myVote = useQuery({
    refetchInterval: 30_000,
    gcTime: 0,
    queryKey: ["my-vote", thesisUuid, user?.id],
    enabled: !!user && !!thesisUuid && !data.thesis.local,
    queryFn: async () => {
      const result = await supabase
        .from("thesis_votes")
        .select("side")
        .eq("thesis_id", thesisUuid!)
        .eq("user_id", user!.id)
        .maybeSingle();
      if (result.error) throw new Error("Could not load your vote.");
      return result.data?.side ?? null;
    },
  });
  const publicThesis = data.thesis;
  const paid = publicThesis.accessType === "premium" || publicThesis.accessType === "super";
  const protectedOriginal = useQuery({
    ...protectedThesisQuery(publicThesis.uuid ?? "", user?.id),
    enabled: typeof window !== "undefined" && ready && !!user && paid && !!publicThesis.uuid,
  });
  // Identity-scoped data is rendered only while the matching session is ready.
  const privateData =
    ready && user && paid && !protectedOriginal.isError ? protectedOriginal.data : null;
  const locked = paid && !privateData;
  const thesis = privateData ? { ...publicThesis, ...privateData.body } : publicThesis;
  const updates = paid ? (privateData?.updates ?? []) : data.updates;
  const comments = paid ? (privateData?.comments ?? []) : data.comments;
  const related = data.related;
  useThesisView(thesis, id);
  const isOwn = thesis.local ? thesis.handle === "you" : !!user && thesis.authorId === user.id;
  const evidence = evidenceLinks(thesis);
  const total = thesis.votes.agree + thesis.votes.disagree;
  const refresh = async () => {
    if (thesis.local) {
      onLocalChange?.();
      return;
    }
    await refreshThesisData(queryClient);
  };
  const needAuth = !thesis.local && (!user || !profile);

  async function vote(side: "agree" | "disagree") {
    if (thesis.local) {
      try {
        updateThesis(thesis.id, (t) => ({
          ...t,
          votes: { ...t.votes, [side]: t.votes[side] + 1 },
        }));
        await refresh();
      } catch {
        toast.error("Could not save this local interaction.");
      }
      return;
    }
    if (needAuth) {
      toast("Sign in to vote.");
      return;
    }
    if (writeLock.current || myVote.isPending || myVote.isError) return;
    writeLock.current = true;
    setBusy("vote");
    try {
      const current = myVote.data;
      const res =
        current === side
          ? await supabase
              .from("thesis_votes")
              .delete()
              .eq("thesis_id", thesis.uuid!)
              .eq("user_id", user!.id)
          : await supabase
              .from("thesis_votes")
              .upsert({ thesis_id: thesis.uuid!, user_id: user!.id, side });
      if (res.error) throw res.error;
      await Promise.all([refresh(), myVote.refetch()]);
    } catch {
      toast.error("Your vote could not be saved. Please try again.");
    } finally {
      writeLock.current = false;
      setBusy(null);
    }
  }
  async function addComment(e: FormEvent) {
    e.preventDefault();
    setFormError("");
    const text = comment.trim();
    if (!text || text.length > 1000 || needAuth || writeLock.current) return;
    writeLock.current = true;
    setBusy("comment");
    try {
      if (thesis.local) {
        updateThesis(thesis.id, (t) => ({
          ...t,
          comments: [...t.comments, { author: "You", text, date: new Date().toISOString() }],
        }));
      } else {
        if (commentAttempt.current?.text !== text)
          commentAttempt.current = { id: crypto.randomUUID(), text };
        const { error } = await supabase.from("thesis_comments").upsert(
          {
            id: commentAttempt.current.id,
            thesis_id: thesis.uuid!,
            author_id: user!.id,
            body: text,
          },
          { onConflict: "id", ignoreDuplicates: true },
        );
        if (error) throw error;
      }
      commentAttempt.current = null;
      setComment("");
      await refresh();
    } catch {
      setFormError("Your comment could not be saved. Please try again.");
    } finally {
      writeLock.current = false;
      setBusy(null);
    }
  }
  async function addUpdate(e: FormEvent) {
    e.preventDefault();
    setFormError("");
    const text = update.trim();
    if (!text || text.length > 2000 || !isOwn || writeLock.current) return;
    writeLock.current = true;
    setBusy("update");
    try {
      if (thesis.local) {
        updateThesis(thesis.id, (t) => ({
          ...t,
          updates: [...t.updates, { text, date: new Date().toISOString() }],
        }));
      } else {
        if (updateAttempt.current?.text !== text)
          updateAttempt.current = { id: crypto.randomUUID(), text };
        const { error } = await supabase.from("thesis_updates").upsert(
          {
            id: updateAttempt.current.id,
            thesis_id: thesis.uuid!,
            author_id: user!.id,
            user_id: user!.id,
            body: text,
            content: text,
          },
          { onConflict: "id", ignoreDuplicates: true },
        );
        if (error) throw error;
      }
      updateAttempt.current = null;
      setUpdate("");
      await refresh();
    } catch {
      setFormError("Your update could not be saved. Please try again.");
    } finally {
      writeLock.current = false;
      setBusy(null);
    }
  }
  async function copyUrl() {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Could not copy the link.");
    }
  }
  async function share() {
    if (navigator.share) {
      try {
        await navigator.share({ title: thesis.headline, url: shareUrl });
      } catch {
        /* dismissed */
      }
    } else copyUrl();
  }
  async function downloadCard() {
    try {
      const cardTheme = resolveShareCardTheme(preference, resolved);
      const canvas = document.createElement("canvas");
      const logo = await loadBrandLogo();
      drawThesisShareCard(canvas, publicThesis, shareUrl, logo, cardTheme);
      const a = document.createElement("a");
      a.download = `thesis-${thesis.ticker.toLowerCase()}.png`;
      a.href = canvas.toDataURL("image/png");
      a.click();
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Could not generate the card. Please retry.",
      );
    }
  }
  const signInLink = (
    <Link to="/auth" search={{ next: `/thesis/${thesis.id}` }} className="inline-link">
      {user ? "Finish your profile" : "Sign in"}
    </Link>
  );

  return (
    <SiteLayout>
      <div className="container-wide detail-page">
        <Link to="/explore" className="back-link">
          <ArrowLeft size={16} /> ALL THESES
        </Link>
        <div className="detail-grid">
          <article className="detail-main">
            <div className="detail-kicker">
              <ThesisTokenLink thesis={thesis} className="ticker-tag">
                {thesis.ticker}
              </ThesisTokenLink>
              <PositionBadge position={thesis.position} />
              <span className={`status-tag status-${thesis.status.toLowerCase()}`}>
                <span />
                {thesis.status.toUpperCase()}
              </span>
            </div>
            <h1>{thesis.headline}</h1>
            <div className="detail-author">
              <div className="detail-author-identity">
                {thesis.profileHandle && thesis.authorId && !thesis.local ? (
                  <Link
                    className="author-profile-link"
                    to="/u/$username"
                    params={{ username: thesis.profileHandle }}
                  >
                    <Avatar name={thesis.author} src={thesis.avatarUrl} />
                    <span>
                      <strong>{thesis.author}</strong>
                      <span>@{thesis.profileHandle}</span>
                    </span>
                  </Link>
                ) : (
                  <>
                    <Avatar name={thesis.author} src={thesis.avatarUrl} />
                    <strong>{thesis.author}</strong>
                    <span>@{thesis.handle}</span>
                  </>
                )}
              </div>
              <div>
                <span>
                  Published{" "}
                  <time dateTime={thesis.date} suppressHydrationWarning>
                    {formatTimestamp(thesis.date)}
                  </time>
                </span>
              </div>
            </div>
            {!thesis.local && thesis.uuid && (
              <SaveThesisButton thesisId={thesis.uuid} slug={thesis.id} />
            )}
            {thesis.local ? (
              <div className="form-note">
                <p>
                  LOCAL DEMO · Saved only in this browser. This URL is not a public publication.
                  Votes, comments and updates here are local demonstrations.
                </p>
              </div>
            ) : (
              thesis.demo && <DemoNotice />
            )}
            {paid && (
              <div className="form-note">
                <div>
                  <strong>
                    {publicThesis.accessType === "super" ? "SUPER THESIS" : "PREMIUM THESIS"}
                  </strong>
                  {locked && (
                    <>
                      <p>
                        {publicThesis.accessType === "super"
                          ? "Available only to this creator’s active Inner Thesians."
                          : `Active Inner Thesians have access. A one-time purchase${publicThesis.unlockPriceAtomic ? ` of ${displayAtomic(publicThesis.unlockPriceAtomic)} USDC` : ""} provides lifetime access to this version.`}
                      </p>
                      {user && protectedOriginal.isFetching ? (
                        <p role="status">Checking your research access…</p>
                      ) : null}
                      {user && protectedOriginal.isError ? (
                        <p role="alert">
                          Could not check access.{" "}
                          <Button
                            variant="outline"
                            onClick={() => void protectedOriginal.refetch()}
                          >
                            Retry access
                          </Button>
                        </p>
                      ) : null}
                      {!user && <p>{signInLink} to check your access.</p>}
                      {publicThesis.authorId &&
                        (publicThesis.accessType === "super" ? (
                          <ProfileSubscriptionAction creatorId={publicThesis.authorId} />
                        ) : publicThesis.protectedVersionId ? (
                          <ResearchCheckoutAction
                            kind="premium"
                            targetId={publicThesis.protectedVersionId}
                            creatorId={publicThesis.authorId}
                            label="Unlock thesis"
                          />
                        ) : (
                          <p>Checkout is unavailable for this version.</p>
                        ))}
                    </>
                  )}
                </div>
              </div>
            )}
            <div className="detail-body">
              <span className="eyebrow">
                {locked ? "PUBLIC PREVIEW" : "THE ORIGINAL THESIS · IMMUTABLE"}
              </span>
              <p>{thesis.reasoning}</p>
            </div>
            <div className="detail-parameters">
              <div>
                <span>ASSET</span>
                <strong>
                  <ThesisTokenLink thesis={thesis}>
                    {thesis.asset} / {thesis.ticker}
                  </ThesisTokenLink>
                </strong>
              </div>
              <div>
                <span>CONVICTION</span>
                <strong>{thesis.conviction} / 10</strong>
              </div>
              <div>
                <span>TIME HORIZON</span>
                <strong>{thesis.horizon}</strong>
              </div>
              <div>
                <span>EXPIRES</span>
                <strong>{thesis.expiresAt ? formatDate(thesis.expiresAt) : "—"}</strong>
              </div>
              <div>
                <span>PRICE TARGET</span>
                <strong>{locked ? "Protected" : thesis.target || "None set"}</strong>
              </div>
              <div>
                <span>STATUS</span>
                <strong>{thesis.status.toUpperCase()}</strong>
              </div>
            </div>
            {thesis.resolution && (
              <div className="invalidation">
                <span className="eyebrow">RESOLUTION</span>
                <p>{thesis.resolution}</p>
              </div>
            )}
            {!locked && (
              <div className="invalidation">
                <span className="eyebrow">INVALIDATION · WHAT WOULD CHANGE THEIR MIND</span>
                <p>{thesis.invalidation}</p>
              </div>
            )}
            {!!privateData?.images.length && (
              <section className="evidence">
                <h2>ANALYSIS IMAGES.</h2>
                <div className="thesis-image-grid">
                  {privateData.images.map((image, index) => (
                    <figure key={image.path}>
                      <a href={image.url} target="_blank" rel="noopener noreferrer">
                        <img
                          src={image.url}
                          alt={`Analysis image ${index + 1} for ${thesis.asset}`}
                          loading="lazy"
                        />
                      </a>
                    </figure>
                  ))}
                </div>
              </section>
            )}
            {!paid && !!thesis.imageCount && thesis.uuid && (
              <ThesisImages thesisId={thesis.uuid} asset={thesis.asset} />
            )}
            {evidence.length > 0 && (
              <section className="evidence">
                <span className="eyebrow">SUPPORTING EVIDENCE</span>
                <ul>
                  {evidence.map((link) => (
                    <li key={link}>
                      <a href={link} target="_blank" rel="noopener noreferrer">
                        <span>
                          <strong>{evidenceHost(link)}</strong>
                          <small>{link}</small>
                        </span>
                        <ArrowUpRight size={16} />
                      </a>
                    </li>
                  ))}
                </ul>
                <p className="evidence-note">
                  Links are supplied by the author and are not verified by THESIS.
                </p>
              </section>
            )}

            {!paid && !thesis.local && !thesis.demo && thesis.uuid && (
              <ThesisMarketTracking thesisId={thesis.uuid} />
            )}
            {!paid && !thesis.local && !thesis.demo && thesis.uuid && (
              <ResolutionPanel
                key={`resolution:${thesis.uuid}`}
                thesisId={thesis.uuid}
                authorId={thesis.authorId}
                resolved={thesis.status === "Resolved"}
              />
            )}

            {paid && !thesis.local && !thesis.demo && thesis.uuid && (
              <ProtectedSettlementPanel
                original={privateData?.body ?? null}
                settlement={privateData?.settlement ?? null}
                expiresAt={publicThesis.expiresAt}
              />
            )}

            {!thesis.local && !thesis.demo && thesis.uuid && (
              <ThesisAnchor
                key={`proof:${thesis.uuid}`}
                thesisId={thesis.uuid}
                authorId={thesis.authorId}
                protectedContent={paid}
              />
            )}

            {!paid && !thesis.local && !thesis.demo && thesis.uuid && (
              <ResearchEditions thesisId={thesis.uuid} authorId={thesis.authorId} />
            )}

            {!locked && (
              <section className="updates-section">
                <div className="detail-section-header">
                  <span className="eyebrow">THE RECORD</span>
                  <h2>UPDATES.</h2>
                </div>
                {updates.length ? (
                  updates.map((u) => (
                    <div className="update-item" key={u.id}>
                      <span suppressHydrationWarning>{formatTimestamp(u.date)}</span>
                      <p>{u.text}</p>
                    </div>
                  ))
                ) : (
                  <p className="quiet-copy">
                    No updates yet. The original idea stays on the record.
                  </p>
                )}
                {isOwn && (
                  <form onSubmit={addUpdate} className="response-form">
                    <label htmlFor="update">APPEND AN UPDATE</label>
                    <textarea
                      id="update"
                      value={update}
                      onChange={(e) => setUpdate(e.target.value)}
                      maxLength={2000}
                      required
                      placeholder="What has changed since you published? The original stays untouched."
                    />
                    <Button type="submit" disabled={busy !== null}>
                      Add update <ArrowUpRight />
                    </Button>
                  </form>
                )}
              </section>
            )}
            {!locked && (
              <section className="discussion-section">
                <div className="detail-section-header">
                  <span className="eyebrow">THE CONVERSATION</span>
                  <h2>DISCUSSION.</h2>
                </div>
                <div className="vote-row">
                  <ThesisViewCount thesis={thesis} />
                  <Button
                    variant={myVote.data === "agree" ? "default" : "outline"}
                    onClick={() => vote("agree")}
                    disabled={
                      busy !== null ||
                      (!thesis.local && !!user && (myVote.isPending || myVote.isError))
                    }
                    aria-pressed={myVote.data === "agree"}
                  >
                    <ThumbsUp /> Agree · {thesis.votes.agree}
                  </Button>
                  <Button
                    variant={myVote.data === "disagree" ? "default" : "outline"}
                    onClick={() => vote("disagree")}
                    disabled={
                      busy !== null ||
                      (!thesis.local && !!user && (myVote.isPending || myVote.isError))
                    }
                    aria-pressed={myVote.data === "disagree"}
                  >
                    <ThumbsDown /> Disagree · {thesis.votes.disagree}
                  </Button>
                  <Button variant="outline" onClick={() => commentRef.current?.focus()}>
                    <MessageCircle /> Comment · {comments.length}
                  </Button>
                </div>
                {myVote.isError && (
                  <p className="form-error" role="alert">
                    Could not load your vote.{" "}
                    <Button variant="outline" onClick={() => void myVote.refetch()}>
                      Try again
                    </Button>
                  </p>
                )}
                <p className="vote-context">
                  {total
                    ? `${Math.round((thesis.votes.agree / total) * 100)}% agree from ${total} ${total === 1 ? "vote" : "votes"}. Popularity is not proof of accuracy.`
                    : "No votes yet. Popularity is not proof of accuracy."}
                </p>
                <div className="comments-list">
                  {comments.map((c) => (
                    <div className="comment-item" key={c.id}>
                      <Avatar name={c.author} />
                      <div>
                        <strong>
                          {c.author}{" "}
                          <span suppressHydrationWarning>
                            · @{c.handle} · {formatDate(c.date)}
                          </span>
                        </strong>
                        <p>{c.text}</p>
                      </div>
                    </div>
                  ))}
                  {!comments.length && (
                    <p className="quiet-copy">
                      <MessageCircle size={17} /> No comments yet. Start a thoughtful conversation.
                    </p>
                  )}
                </div>
                {needAuth ? (
                  <p className="quiet-copy">{signInLink} to vote and join the discussion.</p>
                ) : (
                  <form onSubmit={addComment} className="response-form">
                    <label htmlFor="comment">ADD TO THE DISCUSSION</label>
                    <textarea
                      ref={commentRef}
                      id="comment"
                      value={comment}
                      onChange={(e) => setComment(e.target.value)}
                      maxLength={1000}
                      required
                      placeholder="Bring a counterpoint, a question, or a fresh perspective."
                    />
                    <Button type="submit" disabled={busy !== null}>
                      Post comment <ArrowUpRight />
                    </Button>
                  </form>
                )}
                {formError && <p className="form-error">{formError}</p>}
              </section>
            )}
            {related.length > 0 && (
              <section className="related-section">
                <div className="detail-section-header">
                  <span className="eyebrow">SAME ASSET</span>
                  <h2>MORE ON {thesis.ticker}.</h2>
                </div>
                <div className="published-record-list">
                  {related.map((t) => (
                    <PublishedThesisCard key={t.id} thesis={t} />
                  ))}
                </div>
              </section>
            )}
          </article>

          <aside className="detail-aside">
            <div className="aside-inner">
              <div className="thesis-share-heading">
                <span className="eyebrow">SHARE THE IDEA</span>
                <ThesisTip thesis={thesis} />
              </div>
              <ThesisShareCard thesis={publicThesis} url={shareUrl} />
              <div className="share-actions">
                <Button variant="outline" disabled={thesis.local} onClick={share}>
                  <Share2 /> Share
                </Button>
                <Button variant="outline" onClick={copyUrl}>
                  {copied ? <Check /> : <Copy />}
                  {copied ? "Copied" : "Copy link"}
                </Button>
                <Button
                  variant="outline"
                  onClick={downloadCard}
                  disabled={!thesis.local && !shareUrl}
                >
                  <Download /> Download card
                </Button>
                {!thesis.local && (
                  <Button asChild variant="outline">
                    <a
                      href={`https://twitter.com/intent/tweet?text=${encodeURIComponent(`${thesis.headline} — ${thesis.ticker} ${thesis.position.toLowerCase()} via THESIS`)}&url=${encodeURIComponent(shareUrl)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Share on X <ArrowUpRight />
                    </a>
                  </Button>
                )}
              </div>
              <p className="aside-disclaimer">
                The original thesis and its timestamp can never be edited. Only the author can
                append updates.
              </p>
            </div>
          </aside>
        </div>
      </div>
    </SiteLayout>
  );
}
