# Prediction resolution rollout

This repository uses THESIS's Lovable Cloud database (`zeppwpskrwjknwoevgsc`). The separate personal Supabase project is not THESIS's active database. Do not run these scripts there.

## Apply before merging

1. Run `inspect_resolution.sql` in THESIS's Lovable Cloud SQL editor and export its result. Inspect any existing resolution/reviewer tables or functions before proceeding. The expected existing thesis columns are `resolved_at`, `resolution`, `prediction_outcome`, `resolution_verified_at`, and `resolution_source`, plus `thesis_profile_stats(uuid)`. If another resolution workflow exists, reconcile it deliberately instead of applying this migration over it.
2. Run `migrations/20261003221622_prediction_resolution.sql`. It adds a private reviewer membership table, public immutable requests/reviews, and an explicit accuracy eligibility flag. Original publications, previous results and unrelated tables are preserved. Preflight stops on conflicting new objects. Do not rerun to overwrite a working deployment.
3. Run `migrations/20261003230601_restrict_resolution_function_grants.sql` to explicitly remove anonymous access from both review RPCs, including installations with direct default grants. This follow-up changes no records and can be run again safely. Then run `verify_resolution.sql`. Compare profile/thesis/verified counts to the inspection output. On the current database, the last verified totals were one profile and six theses, including five legacy demos; recheck rather than assuming those counts are unchanged.
4. Have the chosen independent reviewer register and complete a profile. Replace the placeholder in `grant_resolution_reviewer.sql` with their exact username and run it as database administrator. There is no automatic grant from email, user-editable metadata or frontend code. At least two distinct accounts are needed to review an author's prediction. A designated reviewer still cannot review their own theses.
5. Merge the PR after the database checks pass. Lovable receives the code through the existing GitHub sync. Sign in as the author and designated reviewer for the acceptance checks below.

## Acceptance checks

- Open a real thesis. The immutable original remains visible above the resolution record.
- Its author submits correct/incorrect/void with an HTTPS evidence link and a detailed explanation. A pending claim is public but leaves resolution and accuracy unchanged. A repeated network attempt uses the same request UUID, and the database permits only one pending claim per thesis.
- Visit `/review` as the independent reviewer. Open a queued claim, read the original criteria and evidence, and confirm the asset identity, deadline and invalidation. Pick the verified outcome, provide an HTTPS source and review reasoning, and explicitly decide whether the original correct/incorrect prediction qualifies for accuracy.
- Optionally request an automatic price check and attach its latest available snapshot when approving. Unsupported/ambiguous asset identities, missing targets/deadlines, missing candles and provider failures yield errors; use independent evidence instead. Missing prices never establish an outcome.
- Reject a claim: the thesis stays unresolved; the rejection remains public and the author may submit a new claim.
- Approve a qualifying correct or incorrect claim: thesis status, detail, profile counts and accuracy refresh without a page reload. Void, unverified, unmeasurable and explicitly excluded outcomes do not affect the denominator. Previous verified results retain their established eligibility behavior.
- Verify that the author cannot approve their own thesis, ordinary accounts cannot finalize reviews or grant themselves membership, and completed reviews and original thesis content cannot be edited or deleted.

## Accuracy and evidence limits

Accuracy is `correct / eligible verified resolved predictions`, with the denominator displayed. Resolution claims are currently author-initiated; this is the reviewed sample, not a guarantee that every published prediction has been adjudicated. Open and expired unresolved predictions remain visible in profile counts. There is no fabricated zero accuracy when the denominator is empty.

Automatic evidence uses Coinbase Exchange's public USD spot endpoints without an API key. It supports BTC/Bitcoin, ETH/Ethereum, SOL/Solana, ADA/Cardano, AVAX/Avalanche and XRP. Asset names must match the allowlist; a ticker alone is insufficient. Before expiry it records the latest trade quote; after expiry it selects the exact last fully completed 60-second candle ending at or before the original deadline. Cached evidence retains its original observation/check timestamps (up to 120 seconds), and missing buckets are never replaced with nearby data.

This compares one price with the original target. It does not establish whether a target was ever reached earlier, whether an invalidation occurred, whether the target was denominated in USD, or whether natural-language conditions were satisfied. A reviewer must verify those criteria from appropriate evidence. Checks are requested on demand and recorded with an approved review; there is no scheduled market crawler or automatic final adjudication. Reviewers are trusted to attest the evidence they record; they cannot change the original prediction or self-review.

Reviewer grants can be revoked administratively by deleting membership from `thesis_private.resolution_reviewers`. The audit history remains. Final outcomes are deliberately immutable in this milestone; appeals/corrections require a separately designed audited process.

## Local verification

`bun run test:database` exercises the migrations against a reconstructed Stage B PostgreSQL fixture with API roles and RLS. `bun run test`, `bun run typecheck`, and `bun run build` cover client validation, provider failures, UI controls and regressions. These checks do not replace the live Lovable catalog and two-account acceptance checks above.

The workspace could not reach the live Coinbase API (the network returned a “Site Unavailable” HTML page). Provider contracts and failure paths are covered by controlled tests; verify the real price-check button from the deployed Lovable server before considering market-data connectivity verified.
