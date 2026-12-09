import { useThesisWallet } from "@/components/wallet/context";
import { anchorPublishedThesis } from "@/lib/publication-anchor";
import { readTokenPrefill, validateTokenPrefillSearch } from "@/lib/thesis-token-prefill";
import { priceAtomic } from "@/lib/research-price";
import { publicationInputSchema } from "@/lib/thesis-input";
import { useEffect } from "react";
import { supabase } from "@/integrations/supabase/client";
import { THESIS_IMAGE_BUCKET } from "@/lib/thesis-image-input";
import { saveDraft, deleteDraft } from "@/lib/research.functions";
import { draftBodySchema, type DraftBody } from "@/lib/research-input";
import { ThesisImagePicker } from "@/components/thesis-image-picker";
import { prepareThesisImage, uploadThesisImage, type DraftImage } from "@/lib/thesis-image-upload";
import { settlementCriteria, type SettlementRule } from "@/lib/settlement-input";
import { TokenPicker } from "@/components/token-picker";
import type { TokenIdentity } from "@/lib/market-input";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, ArrowRight, ArrowUpRight, ArrowDownRight, Info } from "lucide-react";
import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { SiteLayout } from "@/components/thesis-ui";
import {
  MAX_EVIDENCE_LINKS,
  parseEvidence,
  saveThesis,
  type Position,
  type Thesis,
} from "@/lib/theses";
import { thesisInputSchema, publicationExpiry } from "@/lib/thesis-input";
import { refreshThesisData } from "@/lib/refresh-thesis-data";
import { publishThesis } from "@/lib/thesis-db.functions";
import { useSession } from "@/hooks/use-session";

export const Route = createFileRoute("/create")({
  head: () => ({
    meta: [
      { title: "Make a thesis — THESIS" },
      {
        name: "description",
        content:
          "Put your crypto idea on record with clear reasoning, conviction, and an invalidation condition.",
      },
      { property: "og:title", content: "Make a thesis — THESIS" },
      { property: "og:description", content: "Put your crypto idea on record." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  validateSearch: validateTokenPrefillSearch,
  component: CreatePage,
});
function CreatePage() {
  const search = Route.useSearch();
  const token = readTokenPrefill(search.token);
  return (
    <Create
      key={search.token ?? "blank"}
      initialToken={token}
      returnTo={search.token ? `/create?token=${encodeURIComponent(search.token)}` : "/create"}
    />
  );
}
export function Create({
  initialDraft,
  initialToken,
  returnTo = "/create",
}: {
  initialDraft?: { id: string; body: DraftBody };
  initialToken?: TokenIdentity | undefined;
  returnTo?: string;
} = {}) {
  const initial = initialDraft?.body;
  const navigate = useNavigate();
  const wallet = useThesisWallet();
  const queryClient = useQueryClient();
  const { user, profile, ready, error: sessionError, retry } = useSession();
  const [accessType, setAccessType] = useState<"free" | "premium" | "super">(
    initial?.access_type ?? "free",
  );
  const [publicPreview, setPublicPreview] = useState(initial?.public_preview ?? "");
  const [unlockPrice, setUnlockPrice] = useState(initial?.unlock_price ?? "");
  const [position, setPosition] = useState<Position>(initial?.position ?? "Bullish");
  const [conviction, setConviction] = useState(initial?.conviction ?? 7);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [images, setImages] = useState<DraftImage[]>([]);
  const preparedImages = useRef(new Map<string, Blob>());
  const uploadedImages = useRef(new Map<string, string>());
  const [uploadProgress, setUploadProgress] = useState("");
  const [selectedToken, setSelectedToken] = useState<TokenIdentity | null>(
    initial?.token
      ? {
          id: initial.token.id,
          name: initial.token.name,
          symbol: initial.token.symbol,
          ...(initial.token.onchain ? { onchain: initial.token.onchain } : {}),
        }
      : initialDraft
        ? null
        : (initialToken ?? null),
  );
  const [settlementRule, setSettlementRule] = useState<SettlementRule | "">(
    initial?.settlement_rule?.startsWith("cg_") ? initial.settlement_rule : "",
  );
  const [invalidation, setInvalidation] = useState(initial?.invalidation ?? "");
  const [asset, setAsset] = useState(initial?.asset ?? initialToken?.name ?? "");
  const [ticker, setTicker] = useState(initial?.ticker ?? initialToken?.symbol.toUpperCase() ?? "");
  const publishingLock = useRef(false);
  const publicationId = useRef<string | null>(initialDraft?.id ?? null);
  const draftExists = useRef(!!initialDraft);
  const [loadingImages, setLoadingImages] = useState(!!initial?.image_paths.length);
  const [imageLoadFailed, setImageLoadFailed] = useState(false);
  const userId = user?.id;
  useEffect(() => {
    let active = true;
    if (!initialDraft || !userId) return;
    const restore = async () => {
      try {
        const restored: DraftImage[] = [];
        for (const path of initialDraft.body.image_paths) {
          if (!path.startsWith(`${userId}/${initialDraft.id}/`))
            throw new Error("Draft image ownership could not be verified.");
          const result = await supabase.storage.from(THESIS_IMAGE_BUCKET).download(path);
          if (result.error || !result.data)
            throw new Error(
              "A saved draft image could not load. Reload to retry before saving or publishing.",
            );
          if (!active) return;
          const id = path
            .split("/")
            .at(-1)!
            .replace(/\.png$/, "");
          const file = new File([result.data], `analysis-${restored.length + 1}.png`, {
            type: "image/png",
          });
          restored.push({ id, file });
          preparedImages.current.set(id, result.data);
          uploadedImages.current.set(id, path);
        }
        if (active) setImages(restored);
      } catch (cause) {
        if (active) {
          setImageLoadFailed(true);
          setError(cause instanceof Error ? cause.message : "Could not restore draft images.");
        }
      } finally {
        if (active) setLoadingImages(false);
      }
    };
    void restore();
    return () => {
      active = false;
    };
  }, [initialDraft, userId]);
  async function uploadImages() {
    if (!user) throw new Error("Sign in to save this research.");
    publicationId.current ??= crypto.randomUUID();
    const paths: string[] = [];
    for (const [index, image] of images.entries()) {
      setUploadProgress(`Saving analysis image ${index + 1} of ${images.length}…`);
      let path = uploadedImages.current.get(image.id);
      if (!path) {
        let prepared = preparedImages.current.get(image.id);
        if (!prepared) {
          prepared = await prepareThesisImage(image.file);
          preparedImages.current.set(image.id, prepared);
        }
        path = await uploadThesisImage(image, user.id, publicationId.current, prepared);
        uploadedImages.current.set(image.id, path);
      }
      paths.push(path);
    }
    return paths;
  }
  async function savePrivateDraft(formElement: HTMLFormElement) {
    if (
      publishingLock.current ||
      loadingImages ||
      imageLoadFailed ||
      !ready ||
      !user ||
      sessionError
    )
      return;
    publishingLock.current = true;
    setSubmitting(true);
    setError("");
    try {
      const form = new FormData(formElement);
      const strings = Object.fromEntries(
        [
          "asset",
          "ticker",
          "headline",
          "reasoning",
          "invalidation",
          "horizon",
          "target",
          "deadline",
          "evidence",
        ].map((key) => [key, String(form.get(key) ?? "")]),
      );
      const image_paths = await uploadImages();
      const body = draftBodySchema.parse({
        ...strings,
        access_type: accessType,
        public_preview: publicPreview,
        unlock_price: unlockPrice,
        position,
        conviction,
        token: selectedToken,
        settlement_rule: settlementRule,
        image_paths,
      });
      await saveDraft({ data: { id: publicationId.current!, ownerId: user.id, body } });
      draftExists.current = true;
      await queryClient.invalidateQueries({ queryKey: ["research-drafts"] });
      toast.success("Private draft saved.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save your draft.");
    } finally {
      publishingLock.current = false;
      setSubmitting(false);
      setUploadProgress("");
    }
  }
  async function submit(formElement: HTMLFormElement, demo = false) {
    setError("");
    if (publishingLock.current) return;
    const form = new FormData(formElement);
    const evidence = parseEvidence(String(form.get("evidence") ?? ""));
    if (evidence.error) {
      setError(evidence.error);
      return;
    }
    const result = thesisInputSchema.safeParse({
      ...Object.fromEntries(
        ["asset", "ticker", "headline", "reasoning", "invalidation", "horizon", "target"].map(
          (key) => [key, form.get(key) ?? ""],
        ),
      ),
      position,
      conviction,
      settlement_rule: demo ? undefined : settlementRule || undefined,
      invalidation: !demo && settlementRule ? settlementCriteria(settlementRule) : invalidation,
      market_token_id: selectedToken?.onchain ? undefined : selectedToken?.id,
      market_identity: selectedToken?.onchain,
      deadline: form.get("deadline")
        ? new Date(`${form.get("deadline")}T23:59:59.000Z`).toISOString()
        : undefined,
      evidence: evidence.links,
    });
    if (!result.success) {
      setError(
        result.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join(" "),
      );
      return;
    }
    if (demo && accessType !== "free") {
      setError(
        "Premium and Super theses require publishing to THESIS. Choose Free Thesis for a local demo.",
      );
      return;
    }
    if (!demo) {
      try {
        publicationInputSchema.parse({
          ...result.data,
          publication_id: publicationId.current ?? crypto.randomUUID(),
          access_type: accessType,
          ...(accessType !== "free" ? { public_preview: publicPreview } : {}),
          ...(accessType === "premium" ? { unlock_price_atomic: priceAtomic(unlockPrice) } : {}),
        });
      } catch (cause) {
        setError(
          cause instanceof Error ? cause.message : "Check your publication access and price.",
        );
        return;
      }
    }
    if (demo && images.length) {
      setError(
        "Image attachments require publishing to THESIS. Remove the images to save a local demo.",
      );
      return;
    }
    if (!demo && (!ready || !user || !profile || sessionError)) {
      setError("Sign in and complete your profile before publishing, or save a local demo.");
      return;
    }
    publishingLock.current = true;
    setSubmitting(true);
    const data = result.data;
    try {
      if (demo) {
        const thesis: Thesis = {
          ...data,
          id: crypto.randomUUID(),
          local: true,
          author: "You",
          handle: "you",
          date: new Date().toISOString(),
          expiresAt: data.deadline ?? publicationExpiry(data.horizon, new Date()),
          status: "Open",
          updates: [],
          votes: { agree: 0, disagree: 0 },
          comments: [],
        };
        saveThesis(thesis);
        toast.success("DEMO SAVED.", {
          description: "Stored only in this browser. It is not a public share link.",
        });
        await navigate({ to: "/thesis/$id", params: { id: `local-${thesis.id}` } });
      } else {
        publicationId.current ??= crypto.randomUUID();
        const imagePaths = await uploadImages();
        setUploadProgress(images.length ? "Verifying images and publishing…" : "");
        const published = await publishThesis({
          data: {
            ...data,
            ...(imagePaths.length ? { image_paths: imagePaths } : {}),
            publication_id: publicationId.current,
            access_type: accessType,
            ...(accessType !== "free" ? { public_preview: publicPreview } : {}),
            ...(accessType === "premium" ? { unlock_price_atomic: priceAtomic(unlockPrice) } : {}),
          },
        });
        if (draftExists.current) {
          try {
            await deleteDraft({ data: { id: publicationId.current! } });
            draftExists.current = false;
          } catch {
            toast.info(
              "Published successfully. The saved draft could not be removed; you can delete it from your dashboard.",
            );
          }
        }
        const proofNotice = await anchorPublishedThesis(published.id, user!.id, wallet);
        await refreshThesisData(queryClient);
        toast.success("THESIS ON THE RECORD.", {
          description: proofNotice,
        });
        await navigate({ to: "/thesis/$id", params: { id: published.slug } });
      }
    } catch (err) {
      setError(
        demo
          ? "Could not save this demo. Check your browser storage settings."
          : err instanceof Error
            ? err.message
            : "Could not publish your thesis. Please try again.",
      );
    } finally {
      publishingLock.current = false;
      setSubmitting(false);
      setUploadProgress("");
    }
  }
  return (
    <SiteLayout>
      <div className="container-narrow create-page">
        <span className="eyebrow">PUT IT ON THE RECORD / 01</span>
        <h1>
          MAKE A<br />
          <em>THESIS.</em>
        </h1>
        <p className="create-lede">What do you believe, and what would change your mind?</p>
        <div className="form-note">
          <Info size={18} />
          <p>Published theses can’t be edited. Save a private draft until you’re ready.</p>
        </div>
        {sessionError ? (
          <p className="form-error" role="alert">
            {sessionError}{" "}
            <Button type="button" variant="outline" onClick={retry}>
              Try again
            </Button>
          </p>
        ) : ready && (!user || !profile) ? (
          <p className="quiet-copy">
            <Link to="/auth" search={{ next: returnTo }} className="inline-link">
              {user ? "Complete your profile" : "Sign in"}
            </Link>{" "}
            to publish. Local demo saving remains available.
          </p>
        ) : null}
        <p className="quiet-copy">
          <Link to="/demos">Open the demo sandbox</Link>
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submit(e.currentTarget);
          }}
          className="thesis-form"
        >
          <div className="form-section">
            <div className="form-step">PUBLICATION ACCESS</div>
            <label>
              THESIS TYPE
              <select
                aria-label="Thesis type"
                value={accessType}
                disabled={submitting}
                onChange={(event) => {
                  setAccessType(event.target.value as "free" | "premium" | "super");
                }}
              >
                <option value="free">Free Thesis — everyone</option>
                <option value="premium">Premium Thesis — subscribers or one-time purchase</option>
                <option value="super">Super Thesis — subscribers only</option>
              </select>
            </label>
            {accessType !== "free" && (
              <>
                <label>
                  PUBLIC PREVIEW <span>*</span>
                  <textarea
                    aria-label="Public preview"
                    value={publicPreview}
                    onChange={(event) => setPublicPreview(event.target.value)}
                    minLength={40}
                    maxLength={500}
                    rows={3}
                    required
                  />
                  <small className="field-hint">
                    The headline, asset, position, conviction, horizon and this preview are public.
                    Your full analysis, target, invalidation, evidence and images stay private.
                  </small>
                </label>
                <p className="quiet-copy">
                  Automatic settlement is available for Free theses only.
                </p>
              </>
            )}
            {accessType === "premium" && (
              <label>
                UNLOCK PRICE / USDC <span>*</span>
                <input
                  aria-label="Unlock price"
                  inputMode="decimal"
                  value={unlockPrice}
                  onChange={(event) => setUnlockPrice(event.target.value)}
                  maxLength={30}
                  required
                  placeholder="e.g. 5.00"
                />
                <small className="field-hint">
                  $0.10–$10,000, up to five decimal places. You receive 90%; THESIS receives 10%.
                  Purchases give lifetime access to this version.
                </small>
              </label>
            )}
          </div>
          <div className="form-section">
            <div className="form-step">01 / THE ASSET</div>
            <TokenPicker
              selected={selectedToken}
              onSelect={(token) => {
                setSelectedToken(token);
                if (token) {
                  setAsset(token.name);
                  setTicker(token.symbol.toUpperCase());
                }
              }}
            />
            <div className="form-two">
              <label>
                ASSET NAME <span>*</span>
                <input
                  required
                  value={asset}
                  onChange={(e) => {
                    setAsset(e.target.value);
                    setSelectedToken(null);
                  }}
                  name="asset"
                  maxLength={60}
                  placeholder="e.g. Bitcoin"
                />
              </label>
              <label>
                TICKER <span>*</span>
                <input
                  required
                  value={ticker}
                  onChange={(e) => {
                    setTicker(e.target.value);
                    setSelectedToken(null);
                  }}
                  name="ticker"
                  maxLength={10}
                  placeholder="e.g. BTC"
                />
              </label>
            </div>
          </div>
          <div className="form-section">
            <div className="form-step">02 / YOUR POSITION</div>
            <div className="position-choice" role="group" aria-label="Position">
              {(["Bullish", "Bearish"] as const).map((value) => (
                <Button
                  type="button"
                  key={value}
                  variant={position === value ? "default" : "outline"}
                  className={
                    position === value
                      ? value === "Bullish"
                        ? "selected-bull"
                        : "selected-bear"
                      : ""
                  }
                  onClick={() => setPosition(value)}
                >
                  {value === "Bullish" ? (
                    <ArrowUpRight size={20} aria-hidden="true" />
                  ) : (
                    <ArrowDownRight size={20} aria-hidden="true" />
                  )}
                  {value}
                </Button>
              ))}
            </div>
          </div>
          <div className="form-section">
            <div className="form-step">03 / THE ARGUMENT</div>
            <label>
              THESIS HEADLINE <span>*</span>
              <input
                required
                name="headline"
                defaultValue={initial?.headline}
                minLength={10}
                maxLength={160}
                placeholder="The one-sentence version of your idea"
              />
            </label>
            <label>
              YOUR REASONING <span>*</span>
              <textarea
                required
                name="reasoning"
                defaultValue={initial?.reasoning}
                minLength={40}
                maxLength={4000}
                rows={7}
                placeholder="Make the case. What do you see that others might be missing?"
              />
            </label>
            <label>
              WHAT WOULD INVALIDATE THIS? <span>*</span>
              <textarea
                required
                name="invalidation"
                value={settlementRule ? settlementCriteria(settlementRule) : invalidation}
                readOnly={!!settlementRule}
                onChange={(event) => setInvalidation(event.target.value)}
                minLength={10}
                maxLength={1000}
                rows={3}
                placeholder="Be specific about what would change your mind."
              />
            </label>
          </div>
          <div className="form-section">
            <div className="form-step">04 / THE PARAMETERS</div>
            <div className="form-two">
              <label>
                TIME HORIZON <span>*</span>
                <select required name="horizon" defaultValue={initial?.horizon ?? ""}>
                  <option value="" disabled>
                    Select a horizon
                  </option>
                  <option>1 month</option>
                  <option>3 months</option>
                  <option>6 months</option>
                  <option>12 months</option>
                  <option>18 months</option>
                  <option>2 years</option>
                  <option>2–3 years</option>
                  <option>5 years</option>
                </select>
              </label>
              <label>
                TARGET PRICE / USD <span className="optional">OPTIONAL</span>
                <input
                  defaultValue={initial?.target}
                  name="target"
                  maxLength={40}
                  placeholder="e.g. 120000"
                />
                <small className="field-hint">
                  Enter a positive USD amount, without commas or symbols.
                </small>
              </label>
            </div>
            <label>
              EXACT DEADLINE / UTC (OPTIONAL)
              <input
                type="date"
                name="deadline"
                defaultValue={initial?.deadline}
                min={new Date(Date.now() + 86400000).toISOString().slice(0, 10)}
              />
              <small className="field-hint">
                Replaces the horizon deadline. Ends at 23:59:59 UTC.
              </small>
            </label>
            <label>
              SETTLEMENT
              <select
                value={settlementRule}
                onChange={(event) => setSettlementRule(event.target.value as SettlementRule | "")}
              >
                <option value="">No automatic settlement</option>
                <option
                  value="cg_reach_close"
                  disabled={
                    !selectedToken ||
                    (!selectedToken.onchain && selectedToken.id.startsWith("cmc-"))
                  }
                >
                  Reach target before deadline
                </option>
                <option
                  value="cg_deadline_close"
                  disabled={
                    !selectedToken ||
                    (!selectedToken.onchain && selectedToken.id.startsWith("cmc-"))
                  }
                >
                  Meet target at deadline
                </option>
              </select>
              <small className="field-hint">
                CoinGecko Analyst · Hourly listed-coin closes · One-second pinned-pool closes ·
                <strong>48-hour confirmation after each candle closes</strong>
              </small>
              <details className="ui-details">
                <summary>How settlement works</summary>
                <p>
                  CoinGecko Analyst uses hourly closes for listed coins and one-second closes for
                  on-chain pools fixed at publication. Each candle has a 48-hour confirmation delay
                  before any final outcome or accuracy update. Missing evidence stays pending; the
                  provider and interval are never silently substituted.
                </p>
              </details>
              {accessType !== "free" && (
                <small className="field-hint">
                  Your target, criteria and detailed price evidence stay protected.
                </small>
              )}
              {settlementRule && (
                <small className="field-hint">
                  This is a price-only prediction: the displayed invalidation rule replaces
                  additional conditions.{" "}
                  {settlementRule === "cg_reach_close"
                    ? "Any fully completed candle at the saved interval after publication and before the deadline can meet the target. A loss requires complete candle coverage of the entire window."
                    : "Only the final fully completed candle at the saved interval before the deadline decides the outcome."}{" "}
                  The rule, target and deadline become immutable when published.
                </small>
              )}
            </label>
            <label>
              CONVICTION <span>*</span>
              <div className="conviction-control">
                <input
                  type="range"
                  min="1"
                  max="10"
                  value={conviction}
                  onChange={(e) => setConviction(Number(e.target.value))}
                  aria-label="Conviction"
                />
                <strong>
                  {conviction}
                  <small>/ 10</small>
                </strong>
              </div>
            </label>
            <div className="range-labels">
              <span>EXPLORING</span>
              <span>HIGH CONVICTION</span>
            </div>
          </div>
          <div className="form-section">
            <div className="form-step">05 / THE EVIDENCE</div>
            <ThesisImagePicker
              images={images}
              onChange={setImages}
              disabled={submitting || loadingImages || imageLoadFailed || !ready || !user}
            />
            {uploadProgress && <p role="status">{uploadProgress}</p>}
            <label>
              SUPPORTING LINKS <span className="optional">OPTIONAL</span>
              <textarea
                name="evidence"
                defaultValue={initial?.evidence}
                rows={4}
                maxLength={2000}
                placeholder={"https://example.com/report\nhttps://example.com/dataset"}
              />
              <small className="field-hint">
                One link per line · up to {MAX_EVIDENCE_LINKS} links.
              </small>
            </label>
          </div>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          {loadingImages && <p role="status">Restoring private draft images…</p>}
          <p className="quiet-copy">
            Your original is fingerprinted when published.{" "}
            {accessType === "free"
              ? "Next, your wallet will request approval to anchor it on Solana mainnet using real SOL for the network fee. Declining keeps your thesis published with its anchor pending."
              : "Your full protected snapshot stays private. Next, your wallet requests approval to anchor only its fingerprint on Solana mainnet using real SOL for the network fee. Declining keeps your thesis published with its anchor pending."}
          </p>
          <div className="form-actions">
            <Button
              type="button"
              variant="outline"
              disabled={
                submitting || loadingImages || imageLoadFailed || !ready || !user || !!sessionError
              }
              onClick={(event) => {
                if (event.currentTarget.form) void savePrivateDraft(event.currentTarget.form);
              }}
            >
              Save private draft
            </Button>
            <Button variant="ghost" type="button" onClick={() => history.back()}>
              <ArrowLeft /> Back
            </Button>
            <Button
              size="lg"
              type="submit"
              value="publish"
              disabled={
                submitting ||
                loadingImages ||
                imageLoadFailed ||
                !ready ||
                !user ||
                !profile ||
                !!sessionError
              }
            >
              PUBLISH THESIS <ArrowRight />
            </Button>
            <Button
              variant="outline"
              type="button"
              disabled={submitting}
              onClick={(e) => {
                const form = e.currentTarget.form;
                if (form?.reportValidity()) void submit(form, true);
              }}
            >
              SAVE LOCAL DEMO
            </Button>
          </div>
        </form>
      </div>
    </SiteLayout>
  );
}
