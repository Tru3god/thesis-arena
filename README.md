# THESIS

An open arena for crypto research, predictions and a track record backed by market evidence.

**Live app:** https://thesis-arena.chidumebijustin.workers.dev/

## Long Tail hackathon feature — December 2026

THESIS existed before the hackathon. The new feature is a CoinGecko-powered research workflow: discover a token, publish a thesis with a signed publication-price snapshot, follow its movement, and inspect historical target evidence. Existing social research, wallets and share cards provide the surrounding product; they are not presented as newly built hackathon features.

December work is traceable in [PR #89](https://github.com/Tru3god/thesis-arena/pull/89) (CoinGecko primary market data), [PR #90](https://github.com/Tru3god/thesis-arena/pull/90) (on-chain search parsing), and [PR #91](https://github.com/Tru3god/thesis-arena/pull/91) (historical target evidence).

### How CoinGecko API is used

- Token directory, market quotes and price history.
- On-chain discovery by token name, symbol or contract through `/onchain/search/pools`.
- Contract-specific token quotes and pool OHLCV history.
- Server-captured publication snapshots signed with a private HMAC key, retaining price, observation time, token identity and actual source.
- Historical sample comparisons limited to the original publication-to-deadline window.

CoinGecko is the primary provider. Backup sources are labelled when used. Keys stay on the server. TradingView Lightweight Charts renders the charts; it does not supply the CoinGecko data.

### How Solana is used

The same token research flow supports Solana mint addresses, including Jupiter. On-chain identity preserves both network and mint through search, drafting and publication. The wider app also has a Privy embedded Solana wallet; wallet funding or a transaction is not required to inspect the market-data feature.

### Run locally

Prerequisites: Bun, a Supabase project with this repository's schema and RLS migrations applied, and your own CoinGecko API access.

```sh
bun install --frozen-lockfile
cp .env.example .env.local
# Fill .env.local with your own configuration.
bun --env-file=.env.local run dev
```

Public market pages can be inspected without signing in. Publishing, private drafts and watchlists need Supabase authentication. Configure the chosen sign-in provider and local redirect URL in your own Supabase project. Embedded wallets additionally require your own Privy app configuration. This guide does not provision a database or activate payment/settlement jobs.

```sh
bun run typecheck
bun run test
bun run build --config vite.cloudflare.config.ts
```

For Cloudflare, use the build command above and `npx wrangler deploy`. Set public `VITE_*` values in the build environment; set server values and secrets on the Worker. Keep `COINGECKO_PRO_API_KEY` and `THESIS_MARKET_SIGNING_SECRET` server-only. Generate the latter with `openssl rand -hex 32` and retain it: replacing it prevents existing signatures from verifying.

### Demo and current limits

See [the demo guide](docs/coingecko-demo.md) for an end-to-end walkthrough and remaining submission assets.

Historical observations are evidence for review, not an automatic correct/incorrect verdict. Samples may miss intraperiod movements and gaps; the current evidence panel requests at most the most recent 90 days. Existing automatic settlement rules use Coinbase one-minute closes and were not migrated to CoinGecko by this feature. No outcome, accuracy statistic or old publication snapshot is fabricated.

---

## Live backend

Production uses the independently owned Supabase project `srjausujcfoyoxypgbaj`.
See [backend operations](docs/live-backend.md) for verified routing, configuration,
restore repairs and the active settlement schedule.

## Original product design brief

# Thesis Arena

PROJECT: THESIS

Build a premium, minimalist, social-first crypto thesis platform called THESIS.

Core concept

THESIS is a platform where people publish their opinions, predictions and investment theses about crypto assets.

Users should be able to publish an idea, explain their reasoning, declare their conviction, set a time horizon, receive feedback, debate opposing opinions and eventually see whether their thesis was correct.

The core slogan is:

EVERYONE HAS A THESIS. DO YOU?

Secondary slogan: HAVE A THESIS.

Brand identity

The visual identity should be minimalist, distinctive, memorable and internet-native.

Design direction:

- Predominantly black and off-white.
- Oversized, bold typography.
- Generous negative space.
- Minimal borders and subtle shadows.
- Editorial magazine-inspired layouts.
- Small touches of muted green for bullish indicators and red for bearish indicators.
- Smooth, subtle animations.
- No generic crypto gradients.
- No excessive glassmorphism.
- No generic corporate SaaS appearance.

Use the custom THESIS mascot: a small, mysterious, matte-black creature with large eyes, an exposed cream-colored brain and a curious, thoughtful personality.

The mascot should appear sparingly throughout the experience.

Homepage

The hero section should feature:

EVERYONE HAS A THESIS.
DO YOU?

A short description:
“An open arena for crypto ideas, conviction and receipts.”

Primary CTA: MAKE A THESIS.
Secondary CTA: EXPLORE THESIS.

Below the hero, display a live community feed of published theses.

Each thesis card should display:

- Author and profile picture.
- Asset ticker.
- Bullish or bearish position.
- Thesis headline.
- Short reasoning.
- Conviction level.
- Time horizon.
- Publication date.
- Agreement and disagreement counts.
- Comments.
- Current status.

Include navigation to Home, Explore, Leaderboard and Profile.

Create Thesis

Create an intuitive thesis submission experience.

Required fields:

- Asset name and ticker.
- Bullish or bearish.
- Thesis headline.
- Detailed reasoning.
- Conviction from 1–10.
- Time horizon.
- Target price (optional).
- Invalidation condition.

Allow users to publish a thesis and generate a unique shareable page.

Once published, the original thesis and its timestamp must be immutable. Allow users to append updates without rewriting their original thesis.

Thesis battles

Allow users to create opposing thesis discussions around the same asset.

Users can agree or disagree and explain their reasoning.

Display participation numbers and voting percentages without presenting popularity as proof of accuracy.

Leaderboard

Create a leaderboard featuring:

- Most accurate forecasters.
- Most active researchers.
- Best contrarian calls.
- Most debated theses.
- Longest successful streaks.

Only calculate accuracy from resolved predictions with defined criteria. Show sample sizes and avoid treating unresolved predictions as losses.

User profiles

Each user should have:

- Username.
- Profile picture.
- Short bio.
- Total published theses.
- Open theses.
- Resolved theses.
- Historical accuracy.
- Followers.
- Personal thesis feed.
- Achievements and badges.

Share cards

### Profile Sharing & Profile Cards (planned)

Every public profile should support Copy Link, native Share and a downloadable/shareable profile image with the profile owner's PFP, @username, bio and a QR encoding only their full current public URL. The canonical route will be `/profile/{username}`, with compatibility for existing `/u/{username}` links and the `/profile` account page.

### Unique Thesis View Tracking (planned)

Published thesis detail visits should be deduplicated by `(thesis_id, viewer_id)`, using a verified account ID for signed-in users or a persistent anonymous UUID for signed-out visitors. Show actual aggregate views beside existing engagement information; keep raw viewer records private and distinguish unique IDs from unique people.

The full requirements, acceptance criteria, compatibility notes and implementation plan for both features are in [the sharing and views specification](docs/SHARING_AND_VIEWS_SPEC.md).

### Thesis share cards

Every published thesis should automatically generate a beautiful, downloadable social media card.

The card should display the THESIS branding, asset ticker, thesis headline, conviction, author and publication date.

Include buttons to copy the thesis URL, download the card and share on X.

Technical requirements

Build a responsive application that works on desktop and mobile.

Use reusable components and clean architecture.

Prepare the application for Supabase authentication and database integration.

Use realistic sample data initially, but clearly identify it as demo data.

Do not create fake user counts, fake trading activity or fabricated performance statistics.

Prioritize excellent typography, intuitive navigation and a polished mobile experience.

The initial release should focus on the homepage, thesis feed, thesis creation, thesis details and user profiles.

Build the visual foundation first before implementing advanced features.

This project was built with [Lovable](https://lovable.dev).

## Build with Lovable

Continue developing this project in the [Lovable editor](https://lovable.dev/projects/d8472f1d-bcb1-42c9-9630-ab88d5cca1f9).

- **Ship faster**: describe what you want to build and Lovable handles the code.
- **Stay in sync**: every change made in Lovable is committed straight to this repository.
- **Full ownership**: this code is yours. Push to `main` on GitHub and your changes sync back into Lovable, ready for your next prompt.

## Development

### Current implementation

- Signed-in users with a profile can publish to the existing Supabase `theses` table. The server uses the caller's verified identity and row-level security; publication returns the persisted slug.
- Home, Explore and the signed-in Profile read database-backed publications. Sample records remain individually labelled.
- Local demo saving remains available. Existing browser records are retained under `thesis-demo-posts-v1` and shown separately in Explore and Profile. Their detail URLs use `local-` identifiers; old UUID links remain supported. Local demos are not shared publications.
- Original thesis content is protected by the existing SQL trigger. Authors append updates; signed-in users can vote and comment.
- This publishing milestone uses the existing tables and requires no new database migration.

### Validation

Use the committed Bun lockfile for reproducible dependencies:

```sh
bun install --frozen-lockfile
bun run typecheck
bun run test
bun run build
```

Pull requests run type checking, regression tests and the production build through GitHub Actions. The repository-wide lint command also includes legacy formatting issues; changed application files should pass lint before review.

Before release, verify email/Google authentication redirects and run the complete publishing, commenting, voting and author-update journey with test accounts against a development database. Automated publishing tests use controlled Supabase responses and do not prove deployed RLS configuration.

Prefer working locally? You need Node.js and npm — [install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating).

```sh
git clone <this-repository-url>
cd <repository-name>
npm i
npm run dev
```

Profile sharing and view deployment: [rollout guide](docs/SHARING_AND_VIEWS_ROLLOUT.md).


## Proof of Thesis — publication fingerprints and Solana mainnet

New non-demo publications automatically preserve an immutable original snapshot and its exact UTF-8 SHA-256 fingerprint in the publication transaction. All thesis types then request an author-approved mainnet Memo transaction during publishing when the linked wallet is ready. Real SOL pays the network fee. A declined approval, unavailable wallet or pending verification leaves the thesis published with its anchor pending; it never triggers an automatic resend.

Premium/Super originals are anchored without publishing their protected body. Anyone can check the public hash and receipt; the author and readers authorised by the existing purchase/subscription rules can verify the full snapshot. Premium purchases remain version-specific and do not unlock Super research. Private proof responses are authenticated and non-cacheable, and the UI clears private state on sign-out. Existing devnet proofs retain their original network and recovery path.

Only a finalized transaction matching the snapshot, network and linked signing wallet is recorded as anchored. This proves a commitment at transaction time, not outcome accuracy or an earlier publication time. Evidence URLs and image paths are included as references; external file bytes are not hashed.

Apply the new database migration before deploying this publishing flow, confirm the server-only mainnet RPC, then verify an actual author-approved mainnet receipt. A live mainnet transaction has not yet been established by the automated tests. See [mainnet rollout and recovery](docs/publication-proofs-mainnet.md) and the [legacy devnet protocol](docs/proof-of-thesis.md).

The legacy devnet proof was completed live on 6 December 2026 and independently
rechecked against its finalized receipt. See the [recorded checkpoint](docs/proof-of-thesis.md#live-devnet-checkpoint--6-december-2026) for its exact scope and limits.
