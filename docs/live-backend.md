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
price source. The proposed CoinGecko grading policy in draft PR #94 is not live.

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

## Automatic settlement: deployed, activation pending

The `automatic-settlement` Edge Function was deployed from main commit
`e403e608b8c82a2c5d04610512fefd3709db4a40`, preserving existing Coinbase minute-close
rules. It authenticates requests using `x-thesis-job-secret`; gateway JWT checking
is disabled because the worker checks this dedicated secret itself. Missing or
invalid secrets fail closed. Supabase supplies its own URL and service-role key.

The restored project has no cron schedule. To activate the existing worker:

1. Configure a strong `THESIS_SETTLEMENT_JOB_SECRET` in this project's Edge Function
   secrets. Do not paste it into chat, commit it or expose it through `VITE_*`.
2. In the same project's SQL editor, run `supabase/enable_automatic_settlement.sql`
   with that same secret substituted locally. Its URL targets the independent
   project. Inspect any existing Vault secret or schedule rather than overwriting
   one. This starts the existing worker every five minutes.
3. Check `supabase/verify_automatic_settlement.sql` and verify actual successful
   Edge Function responses. A successful cron SQL invocation alone proves only
   that an HTTP request was queued, not that settlement succeeded.

Dashboard authentication is needed to set the function secret with the available
access. No schedule was activated and no predictions were regraded at this
checkpoint. Do not deploy PR #94's schema or worker as part of this restoration.
