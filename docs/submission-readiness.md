# Submission readiness — 10 December 2026

Checkpoint: **16:57 Africa/Lagos, 10 December 2026**. This is a bounded release check, not a claim that every production journey or device has passed.

Reviewed main: `ff4399ea68440a8eb9ed184769456c6d8cd66e09` (through PR #123).
GitHub validation/security checks and the Cloudflare Workers build all reported success.
No publication, purchase, account creation, wallet approval, settlement mutation, secret change or repository-visibility change was performed during this check.

## Live public checks completed

The browser was signed out and used a desktop viewport in its existing System/light appearance.

| Surface                  | Observed result                                                                                                                                                                                 | Evidence                                                                                                                     |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Catalog SOL page         | CoinGecko quote/chart attribution, observation times and chart controls loaded. Consensus appeared below chart/provider copy and before the thesis feed.                                        | [SOL](https://thesis-arena.chidumebijustin.workers.dev/tokens/solana)                                                        |
| Consensus methodology    | Disclosure opened; zero authors displayed no active consensus, no invented percentages and unavailable recency. Test-only SOL posts were not counted as conviction.                             | Catalog SOL page and on-chain JUP page                                                                                       |
| Token Explorer           | BTC/ETH/BNB/SOL shortcuts present; on-chain JUP search returned distinct Solana mint identities. Inspect loaded the JUP snapshot, chart, attribution and consensus.                             | [Tokens](https://thesis-arena.chidumebijustin.workers.dev/tokens)                                                            |
| Full on-chain JUP page   | Exact network/mint retained; CoinGecko quote/chart loaded; consensus above the network/contract-specific feed. Missing 24h change remained unavailable.                                         | [JUP on Solana](https://thesis-arena.chidumebijustin.workers.dev/onchain/solana/JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN) |
| Paid thesis signed out   | Public preview and access prompt visible; price target protected; original criteria and detailed settlement panel not exposed. Proof of Thesis was collapsed initially. No checkout was opened. | [Labelled paid test](https://thesis-arena.chidumebijustin.workers.dev/thesis/thesis-1bf70793-6932-4a73-a3a6-0e51410c8a72)    |
| Public paid-row metadata | Target, numeric target, automatic rule and verification reference remained redacted in the public row. Private invalidation was not copied verbatim into its public field.                      | Read-only production boolean checks; no protected body retained here                                                         |
| Proof receipts           | Database contained three mainnet publication receipts with signature, finalized slot and verification timestamp.                                                                                | Read-only metadata count; this check did not independently replay chain verification                                         |

Three authentic JPEG screenshots are committed under `docs/screenshots/` and embedded in the README. Their rendered times use the browser's timezone; this checkpoint's written times use Africa/Lagos.

The earlier archive verification remains a separate completed check. It excluded ten approved tests without rewriting originals. The paid automatic verification test remains active and outside that archive batch.

## Still to verify

| Priority | Check                                   | Completion criterion                                                                                                                                                                                                                                                                                                                                                                                    |
| -------- | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| High     | Actual phone layouts                    | On iOS Safari and Android Chrome, review 320/375/390/430-width layouts where available: mobile menu, profile avatar/counts/action rows, token chart gestures, consensus disclosures, thesis cards and access dialogs. No horizontal page overflow or inaccessible controls. Test the user's preferred dark/Explorer appearance as well as light. Desktop checks and CSS inspection are not substitutes. |
| High     | Authorised and unauthorised paid access | With existing test accounts, check owner, version-specific Premium purchaser, active subscriber, unauthorised user and signed-out reader. Confirm only entitled readers receive original criteria and evidence. Verify private tabs and cached research clear after sign-out/account change; use an isolated dev/test environment for cancellation, expired memberships and payment scenarios.          |
| High     | Fresh local setup                       | Rehearse from a clean checkout with documented prerequisites. The repository has additive migrations and fixtures but no verified full historical bootstrap for an empty hosted Supabase project. Do not claim that a reset or test fixture creates production safely. Prepare a reproducible isolated bootstrap before claiming one-command full-backend setup.                                        |
| High     | Public source and security              | Repository was still private at this checkpoint. The owner must decide the intended public repository/visibility after checking current files/history. Passing CI credential checks alone is not permission to expose private history. No visibility change was made.                                                                                                                                   |
| High     | Final demo URL                          | Confirm the final video is at most three minutes, accessible without sign-in, uses the current build and distinguishes new December work from the pre-existing platform. No final video URL was verified in this check.                                                                                                                                                                                 |
| Medium   | Live settlement cycle                   | Keep the original policy and job intact until eligible data can be checked. See the pending acceptance checkpoint below.                                                                                                                                                                                                                                                                                |
| Medium   | Public demo rehearsal                   | Reopen app, README assets and video in a clean signed-out browser. Verify screenshots, links, CoinGecko attribution, exact token identity and the QR/share destination. Do not publish, pay or create participation solely to stage a convincing result.                                                                                                                                                |

Automated access/regression tests exist, including `src/test/profiles.test.tsx`,
`src/test/discovery-follows.test.tsx`, `src/test/protected-settlement-panel.test.tsx`,
`src/test/coingecko-settlement-database.test.ts` and the Market Consensus suites.
They do not establish that the pending real-account/device checks above have been completed.

## Paid automatic test — pending acceptance

Read-only production check at **16:57 Africa/Lagos on 10 December 2026**:

- Pinned test `1bf70793-6932-4a73-a3a6-0e51410c8a72` remains waiting.
- Earliest eligible processing remains **13 December 2026 at 00:00 Africa/Lagos**.
- `checked_at` was null; retained settlement evidence count was zero.
- Outcome method, verification timestamp and accuracy eligibility were unset.
- This is not a failed prediction or a completed live settlement.
- Earliest eligibility does not promise a result at that time; provider failures or gaps remain pending.

The existing read-only monitor continues separately. Completion requires the saved mature deciding candle, retained evidence, `resolution_method='automatic'`, verification timestamp, explicit accuracy eligibility and an accuracy change attributable to this test. An HTTP 200, a worker-wide checked count or elapsed time alone is insufficient.

## Submission requirements checked against the official listing

[Official Analytics, Data & Media track](https://superteam.fun/earn/listing/long-tail-analytics-data-and-media-with-coingecko-data/), checked 10 December 2026, requires a live app/demo link, public GitHub repo, publicly viewable video up to three minutes, README setup/environment example, two to four screenshots/GIFs, CoinGecko/Solana explanations and clear new work from 1 December for an existing product. CoinGecko attribution and meaningful Solana use are required. Recheck the actual form before final submission.

The refreshed README describes the new workflow, retains the environment template, includes three authentic screenshots and links traceable December PRs. It does not claim the private repo, video link, clean backend bootstrap or full live paid cycle is already submission-ready.

Research Hub bounty escrow remains devnet-only; deferred mainnet PR #113 is outside this documentation/read-only check.
