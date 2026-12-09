# Paid automatic grading

This change is forward-only. Existing Premium/Super originals, proofs, criteria,
settlement jobs and outcomes are not backfilled or reinterpreted.

## Private policy and evidence

New eligible paid publications can explicitly choose `cg_reach_close` or
`cg_deadline_close`. They require a plain positive USD target, canonical price-only
criteria, supported coin/contract identity and a future complete candle window.
The publisher pins a CoinGecko Analyst reference and preflights confirmed candles.
The same version-2 hourly coin / one-second pinned-pool rules and 172800-second
confirmation delay apply to paid and free predictions. No Coinbase substitution.

The protected original includes `gradingPolicy` in its immutable bytes before the
deferred publication-proof freeze. Private settlement terms project into the
existing worker evaluator only inside security-definer functions. Targets,
criteria and references remain null/redacted in public thesis rows. All SQL
validation, interval alignment, leases, OHLC checks and coverage rules are reused.
A manual claim cannot override a paid automatic rule.

Detailed receipts have a restrictive paid-access RLS policy. Protected reads
require the existing original-version entitlement or active membership; creator
access is unchanged. The authorised original response includes settlement status.
The app returns a deciding close instead of a raw candle batch and sets
`Cache-Control: private, no-store`. Its query remains user-scoped with zero cache
retention. Losing access removes original criteria and grading evidence together.

A verified outcome and accuracy eligibility remain public for reputation. The
public source points to the thesis page (where detailed evidence requires access),
not the private CoinGecko candle URL. The exact source URL is retained privately.
Profile statistics count verified paid automatic results without a public target.
Legacy free and Coinbase eligibility stays unchanged.

## Deployment order

1. Review and apply `20261209220000_paid_automatic_settlement.sql` to the independent
   project `srjausujcfoyoxypgbaj` after the existing CoinGecko/proof migrations.
   Read `docs/live-backend.md`; never restore a backup over live data. This file
   creates private terms and replaces the publication/read/claim/evaluation
   functions in one transaction. It does not update historical rows or jobs.
2. Deploy the application build containing this change. The existing settlement
   Edge Function continues to use the same service-only claim/record RPCs. No new
   key, cron job, worker deployment, wallet transaction or payment is required.
3. With approval to create a new live record, publish an explicitly labelled paid
   test prediction with an automatic rule. Confirm protected fingerprint, one job,
   pinned reference, anonymous denial and authorised access. Check the existing
   scheduled worker's logs/status. A complete production acceptance needs eligible
   post-publication candles plus the full 48-hour delay; a successful local SQL
   test does not prove this elapsed live cycle.

Rollback means disabling new paid automatic choices, not changing the original
rules or removing private terms for published predictions. Retain the compatible
worker/database functions so queued original policies can finish. Do not erase
receipts or convert data gaps into losses.

## Validation

The isolated proof/publication database harness exercises the migration on the
full protected-access schema: untouched historical rows/proofs, idempotence,
invalid identity/interval/delay/criteria rejection, lease replay and unconfirmed
candle rejection, target-hit and deadline outcomes, bearish one-second pools,
incomplete coverage, private RPC/table/evidence permissions, version-specific
Premium purchase, active/cancelled Super access, and public accuracy counts.
Test-only timestamp fixtures backdate new isolated records to evaluate the real
48-hour SQL boundary. Production dates and triggers are never changed.
