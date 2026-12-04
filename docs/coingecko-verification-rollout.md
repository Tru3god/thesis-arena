# CoinGecko verification rollout

New publications use CoinGecko as their verification data source. Existing
publications retain their saved rules and original evidence. Market browsing may
still show labelled backup quotes, but new outcome verification does not silently
substitute another provider when CoinGecko fails.

## New automatic rules

The author explicitly opts into `cg_reach_4h` or `cg_deadline_4h`, with a
positive numeric USD target, original deadline and canonical price-only criteria.
Only Free theses support automatic settlement.

Catalog coins use their saved CoinGecko ID. Contract predictions save a pool,
network, contract and base/quote side at publication; the normal publication flow
chooses the highest-reserve matching pool returned by CoinGecko. Every worker
check revalidates that exact pool's token relationships. It never changes pools
after publication or substitutes a different same-ticker asset.

Both use fully contained, UTC-aligned four-hour candles. CoinGecko catalog OHLC
timestamps are candle **close** times in milliseconds; pool OHLCV timestamps are
candle **start** times in seconds. The shared adapter normalizes both into
`[close_seconds, open, high, low, close]` without resampling. Evidence records the
format, original reference, actual request URL, checked window and normalized
prices. Catalog requests always use `/coins/{id}/ohlc?vs_currency=usd&days=30`,
whose Demo candle body is four hours; pool requests use `ohlcv/hour?aggregate=4`.
No Pro-only range endpoint or paid interval parameter is used.

The catalog endpoint is a rolling 30-day view, not an arbitrary historical range.
The worker must collect evidence while each candle is available. Long predictions
can build a retained history across successive batches. If a gap ages out of the
provider window, it remains unresolved; no later sample or alternative provider
fills it. Provider URLs will show a moving window when reopened later, so the
stored candles, checked window, identity and observation time are the retained
record. A missing old deadline candle also blocks a new catalog reviewer check.

Pool candles must have positive trading volume; empty-interval filling is
disabled. Catalog OHLC does not provide trading volume, and none is invented.

`cg_reach_4h` succeeds when a retained eligible close meets the target. It fails
only when the entire original window has complete four-hour coverage and no match.
The queue advances only through complete batches, at most 299 candles at a time.
`cg_deadline_4h` checks only the final fully completed four-hour candle before the deadline.
The first partial publication interval and final partial deadline interval are excluded.
Bullish comparison is `close >= target`; bearish comparison is `close <= target`.

Automatic grading waits 48 hours after each candle closes to allow for provider
revisions. This is an explicit rule and conservative delay, not an assertion that
the provider can never revise older data. Resolved outcomes remain immutable.
Missing data, provider/plan errors and incomplete coverage remain pending.

## Reviewed verification

New catalog publications use exact-four-hour CoinGecko evidence in the existing
independent-review workflow. Contract publications continue using contract-specific
CoinGecko evidence described in `contract-price-evidence.md`. These are evidence
checks; reviewers must verify original timing, wording and invalidation. An
observation alone does not update accuracy. New accuracy-eligible independent
approvals require a fresh original-identity CoinGecko evidence record; its provider
URL becomes the primary verification source. Missing or stale evidence blocks
eligibility. This is enforced by both the server flow and a restricted database
wrapper, so an omitted checkbox or direct reviewer RPC cannot bypass the source
requirement. Trusted reviewers still attest the original conditions; a server
price check is not an independent oracle. Non-price/unresolvable reviews can be
recorded with independent evidence while excluded from accuracy. Self-review
remains forbidden. Automatic-rule publications cannot be independently overwritten.

## Existing publications

The migration adds a nullable provider column, then sets a default for future
inserts in a separate operation. It does not backfill old rows. Existing Coinbase
minute rules, timestamps, queue cursors, leases, original criteria and results
remain unchanged. New inserts cannot choose those legacy rules or a legacy/null
provider. The database rejects recording a new-policy job through the legacy
recorder and rejects recording a legacy job through the CoinGecko recorder.

## Deploy deliberately

Use the existing THESIS Lovable Cloud project, not an unrelated personal Supabase
project. No production deployment, migration, secret change or job activation is
performed by this PR.

1. Review the migration and take the usual database backup/catalog snapshot.
   Confirm the existing settlement functions and triggers match the repository.
2. Configure server-side `COINGECKO_DEMO_API_KEY` for both the web server and the
   `automatic-settlement` Edge Function. The new catalog and pool verification paths
   both support Demo access; no paid plan is required. An existing Pro key remains
   supported, but the code does not require or purchase one. Never place verification
   keys in VITE variables.
3. Pause the existing settlement schedule during the coordinated rollout. Apply
   `supabase/migrations/20261204150000_coingecko_verification.sql`. It is a one-time
   additive upgrade and deliberately fails if reapplied; do not drop live objects
   to force it through. It creates no cron job and changes no existing outcomes.
4. Deploy all three Edge Function files: `index.ts`, `worker.ts`, `coingecko.ts`.
   Preserve its existing job-secret authentication, URL and service-role setup.
   Deploy the corresponding web code after the migration. Resume the existing
   schedule only after authenticated health and permission checks pass.
5. Verify a genuine new catalog prediction and a genuine new contract prediction
   preserve their references and rules. Confirm an existing legacy job still uses
   its original Coinbase rule. Observe new automatic evidence after the 48-hour
   delay, with no backdating or fabricated outcomes. Check the exact deadline
   source, retained evidence and profile accuracy denominator.

If the provider or credentials are unavailable, automatic-publication
preflight fails rather than claiming verification is ready. A later outage leaves
queued predictions pending. To pause, unschedule the existing job; preserve all
references and evidence. Do not roll back by reinterpreting existing CoinGecko
predictions as Coinbase predictions.

## Limits and validation

Pool closes are prices in a particular market, not execution guarantees or global
token prices. Thin or manipulated pools, pool disappearance, provider revisions,
retention limits and rate limits can prevent reliable outcomes. No synthetic
candle, substituted oracle or nearby sample resolves a gap. Long horizons may
remain unresolvable if provider coverage is lost before the worker records it.

Controlled tests cover timestamp semantics, explicit identity, pool pinning,
coverage, duplicates, wrong-oracle rejection, leases, existing jobs/results,
reviewed-evidence requirements, UTC windows, eligibility and immutable evidence. Live configured-key access and rollout health
must be checked against the actual configured service before merge/deployment.

Provider documentation:
- https://docs.coingecko.com/demo/reference/coins-id-ohlc
- https://docs.coingecko.com/reference/coins-id-ohlc
- https://docs.coingecko.com/demo/reference/pool-ohlcv-contract-address
- https://docs.coingecko.com/reference/top-pools-contract-address
