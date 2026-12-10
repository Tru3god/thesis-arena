# CoinGecko Analyst verification rollout

The CoinGecko policy shipped in PR #94. PR #116 later added private automatic
rules for new eligible Premium/Super publications. Existing Coinbase predictions
retain their saved rules and evidence. This document describes the immutable
policy and the original coordinated rollout procedure; it is not an instruction
to reapply production migrations or restart jobs. See
[the dated release checkpoint](submission-readiness.md) for current live acceptance
status.

## Immutable policy

The author opts into `cg_reach_close` or `cg_deadline_close`, with a positive USD
target, original deadline and canonical price-only criteria. Automatic settlement
is available for eligible new Free theses and, following PR #116, eligible new
Premium/Super theses through protected originals and private terms. Existing paid
originals are not retrofitted. New reviewed predictions use the same Analyst price
resolution and confirmation delay, with independent review still required.

| Asset identity                                    | Endpoint                                                               | Interval   | Maximum batch        |
| ------------------------------------------------- | ---------------------------------------------------------------------- | ---------- | -------------------- |
| Saved CoinGecko catalog ID                        | `/coins/{id}/ohlc/range`, `interval=hourly`                            | Hourly     | 744 closes / 31 days |
| Saved network, contract, pool and base/quote side | `/onchain/networks/{network}/pools/{pool}/ohlcv/second`, `aggregate=1` | One second | 999 closes           |

Each candle becomes eligible **48 hours after its close**, regardless of when the
prediction expires. A deadline prediction can therefore remain pending until its
final eligible close has passed that delay. This conservative confirmation policy
allows time for provider revisions; it does not guarantee older data never changes.
Resolved outcomes remain immutable. Live quotes do not update verified accuracy.

The version-2 reference saves `intervalSeconds` (3600 or 1) and
`confirmationDelaySeconds: 172800`. Pool publication chooses the highest-reserve
matching pool returned by CoinGecko and pins it. Subsequent checks validate that
same pool, original token and side; they never switch to another market.
Chart requests select the exact token address. CoinGecko reports the selected
chart token as `meta.base` after inversion, which must match that saved address. New
publication snapshots include the verification policy. Existing snapshots and
hashes retain their original exact bytes, including protected research proofs.

## Evidence and coverage

CoinGecko catalog OHLC timestamps are close times in milliseconds; pool OHLCV
uses start times in seconds. The adapter normalizes them to close seconds while
retaining OHLC and, for pools, trading volume. Only fully contained UTC intervals
within the original publication/deadline window count. No downsampling, synthetic
candles, nearby substitutes, dynamic pool switching or alternative provider is used.
Pool intervals must have positive volume; empty-interval filling is disabled.
Catalog OHLC does not contain trading volume, and none is invented.

`cg_reach_close` succeeds on a demonstrated eligible close meeting the target. It
fails only with complete coverage of the original eligible window and no match.
`cg_deadline_close` evaluates the exact final complete interval at/before expiry.
Bullish comparison is `close >= target`; bearish comparison is `close <= target`.
Missing data, plan errors and incomplete coverage stay pending. A gap does not
advance the cursor or count as an incorrect prediction. Sparse pools may never
provide complete second-by-second coverage and can remain unresolved.

The worker retains the original reference, actual request URL/window, normalized
candles and format. Pool requests use `before_timestamp=end-1` to exclude a later
interval. Catalog requests use the historical range endpoint, replacing the Demo
rolling 30-day view. Reopening a provider URL may show revised data; the retained
evidence is the record used for the outcome.

One-second monitoring has material API-credit and storage costs. Each run is
bounded and existing retry/backoff behavior remains, but there is no claim that
an Analyst quota supports every pool or volume of predictions. Check actual
credit consumption and coverage before enabling new automatic pool predictions.

## Independent review and existing predictions

New accuracy-eligible approvals require fresh original-identity Analyst evidence
whose candle has passed the same 48-hour delay. After expiry the exact final
candle is required. The provider URL becomes the primary source. The server and
restricted database wrapper enforce this requirement. Reviewers still judge the
original wording, invalidation, timing and pool suitability; price evidence alone
is not independent verification. Self-review remains forbidden. Automatic results
cannot be independently overwritten. Non-price/unresolvable reviews can be
recorded while excluded from accuracy.

Review-time pools for discretionary predictions are selected at review time and
rechecked on approval; they are distinct from publication-pinned automatic rules.
Thin/manipulated pools, provider retention and missing historical intervals can
prevent reliable review. A pool close is not a global token price or execution guarantee.

The migration adds a nullable provider column and separately defaults future
inserts. Old rows are not backfilled. Their Coinbase minute rules, original
criteria, job leases, cursors, timestamps and outcomes remain unchanged. New
inserts cannot opt into legacy/null policies. Each recorder rejects the other
provider's jobs. Previously stored independent-review records remain readable.

## Coordinated rollout procedure (historical deployment reference)

Production is the independent Supabase project **`srjausujcfoyoxypgbaj`**.
Read `live-backend.md`; do not deploy into the historical Lovable backend.

1. Review migrations and take a database/catalog backup. Verify live functions
   and triggers match the expected repository foundation.
2. Configure server-only `COINGECKO_PRO_API_KEY` with Analyst entitlement in both
   the web Worker and existing `automatic-settlement` Edge Function. These new
   paths require the paid Pro host/header; a Demo-only key cannot enable them.
   Existing browsing/legacy credential behavior is unchanged. Never use VITE keys.
3. Pause the existing settlement schedule during rollout. Apply, in order:
   `20261209010000_coingecko_verification.sql` and
   `20261209010100_coingecko_publication_proofs.sql`. They are coordinated upgrades;
   do not drop live objects or reapply one-time migrations to force them through.
4. Deploy the Edge Function's `index.ts`, `worker.ts` and `coingecko.ts` together,
   preserving job-secret authentication and service-role setup. Deploy matching
   web code after both migrations. This PR creates no additional cron job.
5. Test the actual configured Analyst endpoints, permissions, catalog hourly
   range and pinned-pool second data. Publication preflight requires a mature
   sample and rejects unavailable credentials/data. Resume the existing schedule
   only after authenticated health checks pass.
6. Observe genuine new catalog and pool predictions across the full confirmation
   period. Check retained evidence, exact deadlines, original proof verification,
   protected snapshot access and profile accuracy denominator. Confirm a legacy
   Coinbase job still uses its original minute rule. Do not backdate or fabricate
   production outcomes to demonstrate the policy.

A subsequent outage leaves jobs pending. To pause, unschedule the existing job
and preserve references/evidence. Never reinterpret saved CoinGecko predictions
as Coinbase predictions. Controlled tests do not establish live Analyst entitlement,
provider coverage, adequate quota or scheduled production execution; those remain
rollout acceptance checks.

Provider contracts:

- https://docs.coingecko.com/reference/coins-id-ohlc-range
- https://docs.coingecko.com/reference/pool-ohlcv-contract-address
- https://docs.coingecko.com/reference/top-pools-contract-address

## Authenticated access check

`coingecko-verification-readiness` is a separate read-only Edge Function. It
requires the existing settlement job secret and never claims jobs, writes records
or grades predictions. It reports only configuration/access booleans and counts,
with no key, upstream error body or private data. `ready` means both paid endpoints
are accessible; zero confirmed pool samples still means no candle was available
in the tested window, and is not complete coverage or a verified outcome.

A live configured-key check on 9 December 2026 returned HTTP 200 for catalog hourly
ranges, pool identity and pool second OHLCV. Ten catalog closes were eligible. The
highest-reserve WSOL pool returned historical second candles but none within the
latest tested mature window. This confirms access, not automatic grading readiness
for every pool. Automatic publication still requires a nonempty mature preflight.
