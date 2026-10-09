export type Position = "Bullish" | "Bearish";
export type ThesisStatus = "Open" | "Updated" | "Expired" | "Resolved";
export type Thesis = {
  accessType?: "free" | "premium" | "super";
  protectedVersionId?: string | null;
  unlockPriceAtomic?: string | null;
  id: string;
  asset: string;
  ticker: string;
  position: Position;
  headline: string;
  reasoning: string;
  conviction: number;
  horizon: string;
  target?: string | undefined;
  evidence?: string[] | undefined;
  invalidation: string;
  author: string;
  handle: string;
  date: string;
  status: ThesisStatus;
  demo?: boolean;
  local?: boolean;
  updates: { date: string; text: string }[];
  votes: { agree: number; disagree: number };
  comments: { author: string; text: string; date: string }[];
  uuid?: string;
  authorId?: string | null;
  profileHandle?: string | undefined;
  avatarUrl?: string | null | undefined;
  expiresAt?: string | null;
  resolution?: string | null;
  commentCount?: number;
  imageCount?: number;
  viewCount?: number | null;
  marketTokenId?: string | null;
  marketIdentity?: import("./onchain-input").OnchainRef | null;
};

const HORIZON_MONTHS: Record<string, number> = {
  "1 month": 1,
  "3 months": 3,
  "6 months": 6,
  "12 months": 12,
  "18 months": 18,
  "2 years": 24,
  "2–3 years": 36,
  "5 years": 60,
};
export function expiryFromHorizon(horizon: string, from = new Date()): string | null {
  const months = HORIZON_MONTHS[horizon];
  if (!months) return null;
  const d = new Date(from);
  d.setMonth(d.getMonth() + months);
  return d.toISOString();
}
export const formatTimestamp = (date: string) =>
  new Date(date).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZoneName: "short",
  });

export const MAX_EVIDENCE_LINKS = 5;
const MAX_EVIDENCE_CHARS = 300;

const httpUrl = (value: string): URL | undefined => {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url : undefined;
  } catch {
    return undefined;
  }
};

export function parseEvidence(raw: string): { links: string[]; error: string } {
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length > MAX_EVIDENCE_LINKS)
    return {
      links: [],
      error: `Supporting evidence is limited to ${MAX_EVIDENCE_LINKS} links. You listed ${lines.length}.`,
    };
  for (const line of lines) {
    if (line.length > MAX_EVIDENCE_CHARS)
      return {
        links: [],
        error: `Each supporting link must be under ${MAX_EVIDENCE_CHARS} characters.`,
      };
    if (!httpUrl(line))
      return {
        links: [],
        error: `“${line.slice(0, 60)}” isn’t a valid web link. Use a full address starting with http:// or https://, one per line.`,
      };
  }
  return { links: lines.map((line) => httpUrl(line)!.toString()), error: "" };
}

export const evidenceLinks = (thesis: Thesis): string[] =>
  Array.isArray(thesis.evidence)
    ? thesis.evidence.filter((link) => !!httpUrl(link)).slice(0, MAX_EVIDENCE_LINKS)
    : [];

export const evidenceHost = (link: string) => {
  const url = httpUrl(link);
  return url ? url.hostname.replace(/^www\./, "") : link;
};

export const sampleTheses: Thesis[] = [
  {
    id: "bitcoin-monetary-premium",
    asset: "Bitcoin",
    ticker: "BTC",
    position: "Bullish",
    headline: "Bitcoin is becoming the default reserve asset for the internet.",
    reasoning:
      "The interesting shift isn’t a single price catalyst. It’s the slow normalization of holding a scarce, globally transferable asset on balance sheets. Institutional access keeps improving while the supply schedule stays unchanged. I expect that asymmetry to matter more over a multi-year horizon than any single cycle narrative.",
    conviction: 8,
    horizon: "2–3 years",
    target: undefined,
    evidence: ["https://bitcoin.org/bitcoin.pdf"],
    invalidation:
      "Sustained decline in network security or meaningful erosion of Bitcoin’s monetary credibility.",
    author: "Maya Chen",
    handle: "mayach",
    date: "2026-09-18T10:30:00.000Z",
    status: "Open",
    demo: true,
    updates: [],
    votes: { agree: 0, disagree: 0 },
    comments: [],
  },
  {
    id: "ethereum-l2-fees",
    asset: "Ethereum",
    ticker: "ETH",
    position: "Bearish",
    headline: "The L2 success story may not translate into ETH value capture.",
    reasoning:
      "Scaling has made Ethereum substantially more useful, but lower transaction fees also raise a difficult question: how much of that activity accrues to the base asset? I’m watching the relationship between growing rollup activity and actual ETH demand rather than assuming adoption automatically means appreciation.",
    conviction: 7,
    horizon: "12 months",
    evidence: ["https://eips.ethereum.org/EIPS/eip-4844"],
    invalidation:
      "Consistent growth in base-layer fee revenue and ETH burn as rollup usage expands.",
    author: "Noah Okafor",
    handle: "noahresearch",
    date: "2026-09-12T14:00:00.000Z",
    status: "Open",
    demo: true,
    updates: [],
    votes: { agree: 0, disagree: 0 },
    comments: [],
  },
  {
    id: "solana-consumer-apps",
    asset: "Solana",
    ticker: "SOL",
    position: "Bullish",
    headline: "The next crypto breakout will look like a consumer app, not a protocol.",
    reasoning:
      "Low-friction payments and fast settlement make consumer experiences feel less like “using crypto.” If a breakout app retains people for the product rather than speculation, the network underneath could benefit. The signal I care about is recurring use outside trading.",
    conviction: 6,
    horizon: "18 months",
    invalidation:
      "Consumer usage remains concentrated in speculative trading with no durable non-financial retention.",
    author: "Ari Patel",
    handle: "aripatel",
    date: "2026-09-04T09:15:00.000Z",
    status: "Open",
    demo: true,
    updates: [],
    votes: { agree: 0, disagree: 0 },
    comments: [],
  },
  {
    id: "chainlink-oracles",
    asset: "Chainlink",
    ticker: "LINK",
    position: "Bullish",
    headline: "Reliable data is still the least glamorous crypto moat.",
    reasoning:
      "As on-chain finance grows, dependable external data becomes more important, not less. The thesis depends on real usage translating into sustainable demand rather than partnerships alone. I’m tracking integrations that actually reach production.",
    conviction: 7,
    horizon: "2 years",
    invalidation:
      "Production integrations fail to grow or competing oracle networks win the majority of critical volume.",
    author: "Elena Rivers",
    handle: "elenar",
    date: "2026-08-28T16:45:00.000Z",
    status: "Open",
    demo: true,
    updates: [],
    votes: { agree: 0, disagree: 0 },
    comments: [],
  },
];

const STORAGE_KEY = "thesis-demo-posts-v1";
export function readTheses(): Thesis[] {
  if (typeof window === "undefined") return sampleTheses;
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
    const items: Thesis[] = Array.isArray(stored)
      ? stored.filter(isStoredThesis).map((item) => ({ ...item, local: true }))
      : [];
    return [
      ...items,
      ...sampleTheses.filter((sample) => !items.some((item) => item.id === sample.id)),
    ];
  } catch {
    return sampleTheses;
  }
}
function isStoredThesis(value: unknown): value is Thesis {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  const strings = [
    "id",
    "asset",
    "ticker",
    "headline",
    "reasoning",
    "invalidation",
    "author",
    "handle",
    "date",
    "horizon",
  ];
  if (!strings.every((key) => typeof row[key] === "string")) return false;
  if (row["position"] !== "Bullish" && row["position"] !== "Bearish") return false;
  if (
    typeof row["conviction"] !== "number" ||
    !["Open", "Updated", "Expired", "Resolved"].includes(String(row["status"]))
  )
    return false;
  const votes = row["votes"] as Record<string, unknown> | undefined;
  if (!votes || typeof votes["agree"] !== "number" || typeof votes["disagree"] !== "number")
    return false;
  if (
    !Array.isArray(row["comments"]) ||
    !row["comments"].every(
      (c) =>
        c &&
        typeof c.author === "string" &&
        typeof c.text === "string" &&
        typeof c.date === "string",
    )
  )
    return false;
  return (
    Array.isArray(row["updates"]) &&
    row["updates"].every((u) => u && typeof u.text === "string" && typeof u.date === "string")
  );
}

export const thesisRouteId = (thesis: Thesis) => (thesis.local ? `local-${thesis.id}` : thesis.id);

/** Old browser-only records stay accessible without being passed off as shared posts. */
export function readLocalTheses() {
  return readTheses().filter((thesis) => thesis.local);
}
export function saveThesis(thesis: Thesis) {
  const stored = readTheses().filter(
    (item) =>
      !sampleTheses.some(
        (sample) =>
          sample.id === item.id &&
          item.votes.agree === 0 &&
          item.votes.disagree === 0 &&
          item.comments.length === 0 &&
          item.updates.length === 0,
      ),
  );
  localStorage.setItem(STORAGE_KEY, JSON.stringify([thesis, ...stored]));
}
export function updateThesis(id: string, updater: (thesis: Thesis) => Thesis) {
  const all = readTheses();
  const current = all.find((item) => item.id === id);
  if (!current) return;
  const next = updater(current);
  // Original published content is immutable: only votes, comments and appended updates may change.
  const appendOnly = (prev: unknown[], incoming: unknown[]) =>
    incoming.length >= prev.length &&
    prev.every((p, i) => JSON.stringify(p) === JSON.stringify(incoming[i]))
      ? incoming
      : prev;
  const updated: Thesis = {
    ...current,
    votes: next.votes,
    comments: appendOnly(current.comments, next.comments) as Thesis["comments"],
    updates: appendOnly(current.updates, next.updates) as Thesis["updates"],
  };
  // Demo interactions are local too, without changing the original sample record.
  const stored = all
    .filter(
      (item) =>
        !sampleTheses.some((sample) => sample.id === item.id) ||
        item.id === id ||
        item.votes.agree !== 0 ||
        item.votes.disagree !== 0 ||
        item.comments.length !== 0 ||
        item.updates.length !== 0,
    )
    .map((item) => (item.id === id ? updated : item));
  localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
}
export const formatDate = (date: string) =>
  new Date(date).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
