# THESIS

An open arena for crypto research, predictions and a track record backed by market evidence.

**[Open the live app](https://thesis-arena.chidumebijustin.workers.dev/)** · **[Watch the demo](https://x.com/jaywang27_/status/2132388349067374653)** · [Demo guide](docs/coingecko-demo.md) · [Release checks](docs/submission-readiness.md)

THESIS connects three questions:

- **What happened?** CoinGecko market quotes, token identities and historical charts.
- **What do researchers expect?** THESIS Market Consensus, calculated from qualifying published opinions.
- **Who has been right?** Verified prediction outcomes, with eligibility and sample size shown separately from popularity.

## What was built from 1 December 2026 onwards

THESIS existed before the hackathon. The new, separate feature is the **CoinGecko research-accountability workflow**: discover an exact asset, preserve its publication context, inspect community expectations and evaluate eligible original price predictions against retained evidence.

Existing social research, accounts, wallets, subscriptions and sharing provide the surrounding product. They are not all claimed as new hackathon work. The original design brief is [historical context](docs/original-product-design.md), not a list of completed features.

| December work                                                                            | Traceable implementation                                                                                                                                                     |
| ---------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CoinGecko primary market data and on-chain identity discovery                            | [#89](https://github.com/Tru3god/thesis-arena/pull/89), [#90](https://github.com/Tru3god/thesis-arena/pull/90)                                                               |
| Publication market context and historical target evidence                                | [#91](https://github.com/Tru3god/thesis-arena/pull/91)                                                                                                                       |
| CoinGecko Analyst grading with an explicit 48-hour confirmation policy                   | [#94](https://github.com/Tru3god/thesis-arena/pull/94)                                                                                                                       |
| Immutable publication fingerprints and author-approved Solana Memo anchoring             | [#103](https://github.com/Tru3god/thesis-arena/pull/103), [#105](https://github.com/Tru3god/thesis-arena/pull/105), [#106](https://github.com/Tru3god/thesis-arena/pull/106) |
| Compact settlement presentation and private automatic rules for new Premium/Super theses | [#114](https://github.com/Tru3god/thesis-arena/pull/114), [#115](https://github.com/Tru3god/thesis-arena/pull/115), [#116](https://github.com/Tru3god/thesis-arena/pull/116) |
| Author-based Market Consensus in Inspect, full coin pages and full on-chain pages        | [#119](https://github.com/Tru3god/thesis-arena/pull/119), [#120](https://github.com/Tru3god/thesis-arena/pull/120)                                                           |
| Shared compact feeds, owner-approved test archiving and compact mobile profiles          | [#121](https://github.com/Tru3god/thesis-arena/pull/121), [#122](https://github.com/Tru3god/thesis-arena/pull/122), [#123](https://github.com/Tru3god/thesis-arena/pull/123) |

## How CoinGecko API is used

- Token directory, market quotes and historical USD charts.
- On-chain discovery through `/onchain/search/pools`, retaining the network and contract rather than matching a ticker alone.
- Contract-specific quotes and pool OHLCV history.
- Server-captured publication-price context with a private HMAC signature and the actual provider/observation time.
- Analyst verification: hourly catalog OHLC closes or one-second OHLCV closes from an original pinned pool, subject to supported data and coverage.

CoinGecko is the primary provider. Quotes and charts identify their actual source; fallback data is labelled. Server API keys are never included in the browser bundle. TradingView Lightweight Charts renders the charts; it is not the CoinGecko data provider.

### Market Consensus

The main bullish/bearish split counts each author once. Demo and archived records are excluded from the population. Within a rolling 30-day window it selects each author's latest publication, then excludes resolved, expired and reserved technical-test records without reviving an older opinion. Conviction averages and a separate recency-weighted view add context; paid access, followers and historical accuracy do not increase voting power.

No contributors means **No active consensus**, not a fabricated 50/50. Fewer than five means **Limited participation**. CoinGecko coin IDs and exact network/contract populations stay separate. [Full aggregation rules](docs/market-consensus.md).

### Grading and accuracy

New eligible Free, Premium and Super publications can select a CoinGecko automatic price rule. Original policies are immutable. Historical Coinbase predictions keep their original one-minute rules; they are not silently converted or used as substitutes for a saved CoinGecko policy.

Every CoinGecko deciding candle must mature for **48 hours (172800 seconds) after its close**:

- `cg_deadline_close`: floor the saved UTC expiry to its interval and evaluate that exact close after the confirmation delay.
- `cg_reach_close`: a fully contained eligible close can establish a hit. A loss requires complete coverage of the original eligible window.
- Missing candles, provider failures and incomplete coverage remain pending. An HTTP 200 or elapsed deadline alone does not prove settlement.
- Automatic price grading is distinct from independent review of the original criteria. Neither a chart nor a publication proof establishes a prediction outcome.

Premium/Super original criteria and detailed settlement evidence remain protected by the existing purchase/subscription access rules. A verified public outcome and accuracy eligibility can contribute to reputation without exposing paid research. Zero eligible results means accuracy is unavailable, not 0%.

[Analyst policy](docs/coingecko-verification-rollout.md) · [Paid grading](docs/paid-automatic-settlement.md)

## How Solana is used

On-chain research supports Solana mint identities, including Jupiter, through search, drafting and publication. New non-demo publications preserve an immutable SHA-256 original fingerprint. When the linked wallet is ready, publishing requests an author-approved Solana mainnet Memo transaction; declined or unfinished approval leaves the proof pending.

Publication anchoring proves a commitment to content at transaction time, not investment accuracy. Premium/Super proof hashes do not make the protected original public. [Proof behaviour and recovery](docs/publication-proofs-mainnet.md).

Token browsing requires no wallet or transfer. The wider app has separate wallet/payment flows. **Research Hub bounty escrow remains devnet-only**; mainnet publication proofs or paid-thesis checkout do not imply mainnet bounty funding.

## Authentic screenshots

Captured from the live signed-out app on 10 December 2026. These are real UI states, not generated mockups; market values are historical observations, not fixed examples or settlement evidence.

| On-chain market context                                                                                           | Market Consensus                                                                                          | Protected paid research                                                                                                  |
| ----------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| ![Jupiter on Solana with exact mint, CoinGecko attribution and price chart](docs/screenshots/onchain-jupiter.jpg) | ![Live Market Consensus correctly showing zero qualifying authors](docs/screenshots/market-consensus.jpg) | ![Signed-out Premium thesis showing only its public preview and access prompt](docs/screenshots/paid-public-preview.jpg) |

The consensus screenshot intentionally shows an empty population. Technical-test theses are excluded from consensus and are never presented as genuine community conviction.

## Run locally

Prerequisites: Bun, your own CoinGecko API credentials, and a compatible Supabase backend with this application's schema, RLS, Auth and Storage. For a new disposable backend, follow the [guarded development setup](docs/development-bootstrap.md). Privy is additionally required for the embedded-wallet flows.

```sh
git clone https://github.com/Tru3god/thesis-arena.git
cd thesis-arena
bun install --frozen-lockfile
cp .env.example .env.local
# Fill .env.local with your own values.
bun --env-file=.env.local run dev
```

Use matching public/server Supabase settings and configure local authentication redirects. Pro/Analyst entitlement is required for the new verification endpoints; Demo-only access does not enable automatic grading. Keep CoinGecko, signing, service-role and Privy secrets server-only.

**Fresh backend setup:** the [development bootstrap](docs/development-bootstrap.md) supplies the missing baseline and 40 reviewed schema upgrades for an empty disposable Supabase backend. Its seven isolated schema/guard tests pass. On 11 December 2026 the owner completed a fresh ZIP-based Mac/Docker rehearsal covering local Auth, avatar Storage, Free publication/public access and append-only updates; this is owner-reported acceptance, not a comprehensive access-control audit. Import the generated SQL with the guide's `psql` command; CLI 3.6.0's `db query --file` rejected the multi-statement script. This snapshot excludes production scheduling and does not populate Supabase CLI migration history. Do not run test fixtures against production or reset a live database. [Original verification evidence](docs/clean-backend-verification.md) · [Current backend operations](docs/live-backend.md).

## Validation and deployment

```sh
bun run typecheck
bun run test:database
bun run test
bun run build --config vite.cloudflare.config.ts
```

CI runs lint on changed TypeScript, type checks, PostgreSQL/PGlite regressions, application tests, the production build and client secret-isolation checks. Isolated tests do not replace a real-phone check, hosted authentication/access tests or the full live settlement cycle.

For Cloudflare setup use [the hosting guide](docs/cloudflare-hosting.md). The independent production Supabase project is `srjausujcfoyoxypgbaj`; [live-backend.md](docs/live-backend.md) supersedes historical Lovable restore/deployment notes. A merge does not apply database migrations.

## Current verification limits

**Live paid automatic settlement verified — 13 December 2026.** The labelled Premium test [resolved incorrect](https://thesis-arena.chidumebijustin.workers.dev/thesis/thesis-1bf70793-6932-4a73-a3a6-0e51410c8a72) at **00:00:03 Africa/Lagos**, after the full 48-hour candle confirmation delay. Read-only production checks confirmed retained CoinGecko deciding-candle evidence, a settled job, automatic verified outcome metadata, unchanged original snapshot/hash and an attributed accuracy change from no denominator (0/0) to 0 correct out of 1 eligible result (0%). This is a successful verification of the mechanism, not a successful price prediction or evidence of investment performance. Detailed paid criteria and candle receipts remain access-controlled. [Dated evidence and remaining release checks](docs/submission-readiness.md#live-paid-settlement-verified--13-december-2026).

**Live USDC tipping verified — 13 December 2026.** One owner-initiated [Solana mainnet tip](https://solscan.io/tx/5d3Wzndy9GJRh4Vc2JkyRubVJaBPdeJzNF8fBaLnb7VAYGQr17Zi2hxgL46Va5dfTzLij5tisxpQdEbACVtEbv1U) finalized successfully: 0.10 USDC total, split into 0.09 USDC for the publisher and 0.01 USDC for the THESIS treasury. Independent finalized-chain balance checks matched the confirmed application receipt, including both recipients and slot 481008138. This verifies one completed tipping journey; it does not establish every wallet, retry or failure scenario. [Verification details](docs/submission-readiness.md#live-mainnet-tip-verified--13-december-2026).

The owner confirmed the mobile-layout and paid-access checks complete on 10 December 2026; individual device/account scenarios were not itemised in that confirmation. The owner also confirmed the bounded local setup checks on 11 December 2026. The repository is now public. On 14 December 2026, the owner supplied the [public demo video](https://x.com/jaywang27_/status/2132388349067374653) and confirmed successful signed-out playback; this is owner-reported acceptance, not a new independent video replay. Before submission, recheck the official track requirements; local paid access and external service flows were not part of that rehearsal. No test outcome, consensus participation or accuracy is fabricated for the demo.

Built with React/TanStack Start, Supabase, CoinGecko, TradingView Lightweight Charts and Privy. The project originated in [Lovable](https://lovable.dev).
