# Token tracking rollout

This change is additive and stacked on PR #6. Reviewer designation is deferred; market tracking does not depend on a reviewer and cannot verify predictions or change accuracy.

1. In the **THESIS Lovable Cloud** SQL editor, run `inspect_token_tracking.sql` and save its counts/schema export. Do not run this against the separate personal Supabase project. Inspect any existing token tracking implementation before proceeding.
2. Run the complete `migrations/20261003232044_token_tracking.sql`. It adds a private watchlist and nullable immutable CoinGecko ID to existing theses. It refuses to overwrite existing objects. No old thesis is backfilled, changed or deleted.
3. Run `verify_token_tracking.sql`; compare thesis/profile counts with step 1. Test with two real accounts: one account's watchlist must remain invisible to the other.
4. Merge/deploy only after catalog verification. This PR targets `codex/prediction-resolution`; merge PR #6 first and retarget this PR to `main`, preserving commit history. Reviewer access can stay unconfigured.

## Provider configuration

Prices, market capitalization, 24-hour volume and price history are fetched server-side from CoinGecko, in USD, with attribution. Keyless public requests currently work for prototyping. For deployment configure a CoinGecko plan appropriate to traffic: `COINGECKO_DEMO_API_KEY` or `COINGECKO_PRO_API_KEY` in **server secrets only**. Never use a `VITE_` prefix. Pro requests use the fixed Pro host; Demo/keyless requests use the public host. No service-role database key is used. A key is optional for local testing; no paid account is created by this change.

In-process caches reduce request volume (catalog six hours, quotes one minute, charts five minutes), deduplicate concurrent requests, bound stored results, cap uncached provider requests at 20 per minute per server instance, and back off on provider rate limits. These caches are per server instance; multiple instances share provider quota, so monitor API usage before increasing traffic. Public server endpoints have bounded inputs but still require deployment-level rate limiting against abuse. Provider failures show errors; saved tokens can still be removed when quotes fail.

## Identity and accuracy

A new thesis may explicitly choose a token from the provider directory. The selected ID, asset name and ticker must match when publishing and when tracking. Editing name/ticker clears selection. Direct database inserts with a mismatched ID never get a price comparison. Existing publications get tracking only when the original name and ticker match exactly one directory token; no ticker-only guesses or silent backfill. The token's public thesis feed contains explicitly linked publications only.

Tracking shows current price, timestamp, original numeric target and deadline. Quotes over 15 minutes old (or materially future dated) cannot produce a target comparison. Textual/ambiguous targets remain unchanged and have no computed comparison. The chart shows actual sampled prices and an optional target line; it does not manufacture an entry price or prove a target was reached before a deadline. Current comparisons never resolve a thesis or update accuracy. Original publication/deadline and verified resolution workflows remain authoritative.

## Verification

Run `npm test`, `npm run test:database`, `npm run typecheck`, `npm run build` and changed-file ESLint. Database tests use a PostgreSQL fixture and do not alter the live database. Live catalog verification and storage of watchlist records must be completed in Lovable Cloud because the connected administration project is different.
