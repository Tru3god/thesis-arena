# Independent production backend

Verified on 4 December 2026. This operational record supersedes earlier rollout
notes that describe the independent project as a destination awaiting cutover.

| Component                      | Production setting                                                  |
| ------------------------------ | ------------------------------------------------------------------- |
| Frontend                       | `https://thesis-arena.chidumebijustin.workers.dev/`                 |
| Supabase project               | `srjausujcfoyoxypgbaj` (`thesis`)                                   |
| Supabase URL                   | `https://srjausujcfoyoxypgbaj.supabase.co`                          |
| Authentication provider        | `supabase`                                                          |
| Former Lovable-managed project | `zeppwpskrwjknwoevgsc`; do not use for new production configuration |

## Verified live state

The independent project's API logs show successful requests referred by the live
Worker domain, including writes and authentication redirects. The restored data
includes 7 users, 7 profiles, 16 theses, 8 embedded-wallet records and 3,327
settlement-evidence records at this checkpoint. These are observations, not seed
data. Do not restore the old backup over this live database.

Supabase owns authentication, application records, permissions and object storage.
CoinGecko remains a market-data provider; using Supabase does not replace the
price source. PR #94's CoinGecko Analyst policy was rolled out on 9 December 2026;\nsee the verified rollout record below.

## Configuration for future deployments

Use `VITE_AUTH_PROVIDER=supabase`. Point both `VITE_SUPABASE_URL` (client build)
and `SUPABASE_URL` (server runtime) to the independent URL above. Use only this
project's matching publishable key for public client configuration and keep its
service-role key server-only. Never combine an old-project URL with a new key.
Preserve existing market-signing and wallet secrets during frontend deployment.

Client build settings must be rebuilt when changed. This checkpoint verifies
live routing from backend logs; it does not claim to have inspected or replaced
Cloudflare's stored environment variables. Existing live sign-ins were observed;
no new test account or test prediction was created in production.

Storage buckets present: public `thesis-avatars`, private `thesis-images`, private
`research-premium-images`. Six storage objects were present. Object availability
and every signed-in upload path have not been individually retested.

## Restore permission repair

Migration `20261204150351_restore_live_backend_permissions.sql` was applied to
the independent project. It restores service-only settlement/wallet-write RPCs,
authenticated-only wallet/reviewer RPCs, receipt access and trigger permissions.
It also removes client TRUNCATE/REFERENCES/TRIGGER privileges in `public`.
Existing RLS policies and function bodies are retained.

Production checks confirmed denied anonymous settlement claims and working public
vote/status reads. Before/after hashes of theses, wallet records and application
function definitions matched; user, profile and evidence counts also matched.
Run the restore regression with `node scripts/test-restored-backend-permissions.mjs`.

## Automatic settlement: active

The `automatic-settlement` Edge Function was deployed from main commit
`e403e608b8c82a2c5d04610512fefd3709db4a40`, preserving existing Coinbase minute-close
rules. It authenticates requests using `x-thesis-job-secret`; gateway JWT checking
is disabled because the worker checks this dedicated secret itself. Missing or
invalid secrets fail closed. Supabase supplies its own URL and service-role key.

The Vault job secret was generated inside Supabase and copied by the owner into
`THESIS_SETTLEMENT_JOB_SECRET`. The saved secret digest was verified against Vault
without displaying the value. Migration
`20261204151704_prepare_independent_settlement_schedule.sql` installed a disabled
five-minute schedule before credential setup. After an authenticated worker call
returned HTTP 200, the existing job was activated with `cron.alter_job`.

At activation, the worker checked one prediction with no failures and left it
pending because the target had not been reached in the checked interval. The job
is enabled on `*/5 * * * *`. This verifies a real worker invocation and an enabled
schedule; the first timer-triggered run was not yet observed at this checkpoint.
Original criteria and the existing Coinbase grading rules were retained.

For operations, inspect `supabase/verify_automatic_settlement.sql` and actual
Edge Function/HTTP responses. A successful cron SQL invocation alone proves only
that an HTTP request was queued, not that settlement succeeded. Do not rerun
`supabase/enable_automatic_settlement.sql` on this configured project: its guards
intentionally reject an existing secret or job. Pause/resume the existing named
job instead of creating a duplicate. Never commit the secret or expose it through
`VITE_*`.

PR #94's CoinGecko schema and worker are now applied; the following record\nsupersedes the earlier draft status.

## Proof of Thesis — live devnet checkpoint, 6 December 2026

The owner ran `20261206223000_devnet_thesis_anchors.sql` through the SQL Editor and
the deployed application recorded a finalized devnet anchor for thesis
`551955b6-af0d-4b84-acc1-b91bbfdbf241`. The receipt, exact Memo, sole signer and
finalized slot `530256580` were independently rechecked through the public devnet
RPC. The stored hash and current original fields matched. Restricted table/RPC
permissions were verified read-only. See [Proof of Thesis](proof-of-thesis.md) for
the public receipt, scope and limitations. Do not rerun this one-time migration;
SQL Editor application does not by itself establish CLI migration-history tracking.
No mainnet anchor or outcome-verification change is implied.


## CoinGecko Analyst rollout: 9 December 2026

PR #94 was merged as `3dd38a570a5c315b2084e67e500c8adac45d8e30`.
Both coordinated migrations were applied to this independent production project:

- `20261209015303_coingecko_verification` (repository file `20261209010000_coingecko_verification.sql`).
- `20261209015314_coingecko_publication_proofs` (repository file `20261209010100_coingecko_publication_proofs.sql`).

The existing schedule was paused with no in-flight leases, then resumed on the
same job ID and five-minute interval. The updated `automatic-settlement` function
is version 4, with dedicated job-secret authentication retained. Its authenticated
post-deployment call returned HTTP 200 with zero failures. The genuine scheduled
invocation at 01:55 UTC / 02:55 Africa/Lagos also returned HTTP 200 and zero failures.
It found no jobs due; this verifies execution, not a new CoinGecko outcome.

Before/after comparisons confirmed all 18 existing thesis records, their saved
Coinbase rules, and both publication-proof records unchanged. Both original
snapshots still matched their SHA-256 hashes. Anonymous and authenticated direct
CoinGecko settlement recording were denied; service-role recording remained allowed.

The separate `coingecko-verification-readiness` function performs an authenticated,
read-only provider check using the existing job secret. Live configured Analyst
requests returned HTTP 200 for catalog hourly ranges and pool one-second OHLCV.
The check found ten confirmed catalog closes; the tested pool had no eligible
candles in its latest mature window. Access is verified, not complete pool coverage.
No credential values were retrieved, copied, logged or changed.

New predictions use CoinGecko hourly catalog closes or one-second closes from a
publication-pinned pool, after a 48-hour confirmation delay. Existing predictions
retain their original Coinbase behavior. Exact token-address chart selection and
selected-series metadata validation avoid grading the other token in a pool.
Gaps remain pending and do not lower accuracy. New hashes include the verification
policy; existing hash bytes are preserved. See `coingecko-verification-rollout.md`.

Cloudflare's build for the merge completed successfully, and the live publishing
route returned HTTP 200. Cloudflare secret contents were not inspected. A genuine
new CoinGecko prediction and its post-confirmation outcome remain acceptance checks;
no production prediction or outcome was fabricated during rollout.
