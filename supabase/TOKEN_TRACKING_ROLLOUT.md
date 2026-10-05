# Token tracking rollout

For PR #11’s on-chain discovery, charts and signed publication performance additions, follow [UNIFIED_MARKETS_ROLLOUT.md](UNIFIED_MARKETS_ROLLOUT.md). The instructions below describe the original Stage B token feature and legacy catalog providers.

This change is additive and stacked on PR #6. Reviewer designation is deferred; market tracking does not depend on a reviewer and cannot verify predictions or change accuracy.

1. In the **THESIS Lovable Cloud** SQL editor, run `inspect_token_tracking.sql` and save its counts/schema export. Do not run this against the separate personal Supabase project. Inspect any existing token tracking implementation before proceeding.
2. Run the complete `migrations/20261003232044_token_tracking.sql`. It adds a private watchlist and nullable immutable CoinGecko ID to existing theses. It refuses to overwrite existing objects. No old thesis is backfilled, changed or deleted.
3. Run `verify_token_tracking.sql`; compare thesis/profile counts with step 1. Test with two real accounts: one account's watchlist must remain invisible to the other.
4. Merge/deploy only after catalog verification. This PR targets `codex/prediction-resolution`; merge PR #6 first and retarget this PR to `main`, preserving commit history. Reviewer access can stay unconfigured.

## Provider configuration

Live prices, market capitalization and 24-hour volume remain CoinGecko data, fetched server-side in USD with attribution. Configure `COINGECKO_DEMO_API_KEY` or `COINGECKO_PRO_API_KEY` in **Lovable Cloud server secrets only** for the appropriate traffic level. Never use a `VITE_` prefix. Quote failure does not gate backup charts on known token pages or explicitly linked native-asset theses.

Historical chart fallback order is **CoinGecko → CoinMarketCap (when configured) → Kraken → Coinbase → matching cached history**. Each result contains one provider's series, its source, retrieval time, and a stale flag. USD aggregated samples and exchange candle closing prices can differ. No outcome or accuracy is inferred from any chart.

To enable CoinMarketCap, add `COINMARKETCAP_API_KEY` to **Lovable Cloud → server secrets**, then deploy the merged code. Its plan must permit `/v3/cryptocurrency/quotes/historical` with the requested interval and depth. No key is embedded in browser code or a URL. Missing credentials skip CMC; access-denied responses fall through to other providers. No paid plan is purchased by this change.

Bitcoin, Ethereum and Solana have explicit native-asset mappings to CMC IDs and USD exchange pairs. Other CoinGecko tokens retain their primary provider and matching cached history; their symbols are never used to guess exchange membership. To extend CMC coverage, optionally set `COINMARKETCAP_TOKEN_IDS_JSON` in server configuration, e.g. `{"bitcoin":1,"ethereum":1027,"solana":5426}`. Each key is an existing CoinGecko token ID and each value a verified numeric CMC asset ID. Verify wrapped/native assets and contract identity before adding any mapping. Exchange mappings are code-reviewed additions. Dexscreener and Jupiter are not historical chart adapters in this release.

Catalog caching is six hours, live quotes one minute and charts five minutes. Fallback chart snapshots retain at most 128 token/timeframe combinations for up to 24 hours **within one server process**. During outages the matching snapshot is explicitly marked stale and keeps its original retrieval timestamp; there is no substitute token, period, currency or invented history. These snapshots are not durable across server restarts or shared between instances. A durable database snapshot service is a separate deployment change; this feature needs no SQL.

The chain deduplicates concurrent calls, caps concurrency at 12, limits each backup provider to 20 requests per minute per instance, and uses separate rate/access cooldowns. Primary requests use a single 10-second timeout where backups exist; each backup gets 8 seconds. Unsupported assets retain the original primary retry policy. Coinbase uses at most 288 candle intervals per request; Kraken chooses a timeframe that fits its 720-row window and excludes the unfinished candle. Actual sample range is displayed. Empty, wrong-asset, malformed or insufficient backup histories fall through safely. Provider quotas are shared across deployed instances, so production also needs traffic-level rate limiting and usage monitoring.

## Identity and accuracy

A new thesis may explicitly choose a token from the provider directory. The selected ID, asset name and ticker must match when publishing and when tracking. Editing name/ticker clears selection. Direct database inserts with a mismatched ID never get a price comparison. Existing publications get tracking only when the original name and ticker match exactly one directory token; no ticker-only guesses or silent backfill. The token's public thesis feed contains explicitly linked publications only.

Tracking shows current price, timestamp, original numeric target and deadline. Quotes over 15 minutes old (or materially future dated) cannot produce a target comparison. Textual/ambiguous targets remain unchanged and have no computed comparison. The chart shows actual sampled prices and an optional target line; it does not manufacture an entry price or prove a target was reached before a deadline. Current comparisons never resolve a thesis or update accuracy. Original publication/deadline and verified resolution workflows remain authoritative.

## Verification

Run `npm test`, `npm run test:database`, `npm run typecheck`, `npm run build` and changed-file ESLint. Database tests use a PostgreSQL fixture and do not alter the live database. Live catalog verification and storage of watchlist records must be completed in Lovable Cloud because the connected administration project is different.
