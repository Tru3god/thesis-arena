# Unified market data and publication performance

PR #11 extends the existing token system. The database migration is additive: no rows, tables, author policies, original criteria or verified outcomes are replaced. Existing `market_token_id` values remain CoinGecko IDs. On-chain assets use the separate immutable `{network,address}` identity, with case-sensitive Solana mints and normalized EVM contracts. Supported discovery chains: Solana, Ethereum, Base, BSC, Arbitrum and Polygon.

## Apply before deploying

1. Use **THESIS Lovable Cloud**, not the separately connected empty personal Supabase project. Inspect current objects and save row counts with `inspect_unified_markets.sql`. If either new column or trigger already exists, inspect its definition before running this migration; do not overwrite an independent implementation.
2. Run the complete `migrations/20261005003828_unified_markets.sql` in one SQL transaction. It requires the existing Stage B architecture and token tracking migrations. It adds two nullable columns, shape checks, an immutable-content trigger and an indexed on-chain feed. Existing records keep null snapshots and identities. Existing RLS remains authoritative.
3. Run `verify_unified_markets.sql`. Compare thesis/profile counts, grants and RLS with the saved inspection.
4. Add **server-only secrets** in Lovable Cloud:
   - `THESIS_MARKET_SIGNING_SECRET`: a stable random secret of at least 32 characters (generate e.g. `openssl rand -hex 32` locally). This signs publication baselines without giving the publisher a service-role key. Keep the same secret across deployments and instances. Rotating it without a verification key migration makes previous snapshots unverifiable. Never use a `VITE_` prefix, publish the value, or put it into SQL/frontend code.
   - `JUPITER_API_KEY`: enables Solana Price V3 and exact-mint token metadata fallback. Without it, the keyless market providers continue to work.
   - Existing `COINGECKO_DEMO_API_KEY` / `COINGECKO_PRO_API_KEY` and optional `COINMARKETCAP_API_KEY` remain supported. CMC historical access depends on plan entitlement. Existing verified CMC mappings remain unchanged.
5. Merge PR #11 and deploy. Test publication and refresh with two real accounts. Verify usernames/authors, persisted original deadline and token contract, bookmarks, voting, follows and original content immutability.

## Provider roles and fallback

- TradingView **Lightweight Charts 5.2.0** renders the historical USD series with attribution, responsive sizing and cleanup. It supplies no price feed.
- DexScreener discovers tokens and supplies the most liquid matching **base-token pool** snapshot. Different tokens sharing a ticker stay separate. DexScreener volume is the selected pool's volume, not total worldwide volume; FDV is never substituted for missing market cap.
- GeckoTerminal supplies historical OHLCV for a pool whose base/quote relationship matches the original token. USD completed candle closes are sorted, filtered and never invented across empty trade intervals. It also supplies an exact-contract snapshot fallback when DexScreener is unavailable. Its market cap/volume may have different coverage from DexScreener; the UI identifies the provider.
- Jupiter supplies a Solana price when configured; cap/volume remain attributed to the snapshot provider. An omitted/failed Jupiter price leaves the other provider's quote available. Exact-mint metadata enables a Jupiter-only snapshot when other providers fail. Provider observation time is the HTTP retrieval time, **not a guaranteed last-trade time**. Jupiter can omit untraded/unreliable assets. No swaps or wallet actions are performed.
- Existing CoinGecko-token charts retain **CoinGecko → configured CoinMarketCap → explicit Kraken/Coinbase mapping → matching cached chart**. On-chain charts use GeckoTerminal and a matching cached chart. DexScreener/Jupiter are not fabricated historical data substitutes. No ticker-based cross-provider mapping or blended history is used.

Caches and rate budgets are bounded per server process, not shared or durable across restarts. Quote TTL is one minute; historical TTL five minutes; matching historical outage cache up to 24 hours and explicitly stale. Fixed upstream hosts, 8-second on-chain timeouts, 20 requests/minute per provider, 429 cooldowns and in-flight deduplication constrain upstream use. Add deployment-level rate limiting/usage monitoring as traffic grows.

## Performance semantics

For new explicitly linked theses, publication attempts capture a fresh available quote. The snapshot is persisted with an HMAC bound to thesis ID, verified author, canonical token identity, price, source and observation time. Read functions verify the signature and proximity to the database-generated publication time. Direct client-supplied JSON cannot manufacture a trusted baseline. No secret or service-role credential reaches the browser.

If the signing secret is absent or a publication quote is unavailable, publication still works and the UI states that no verified baseline exists. Older publications are never backfilled with fabricated entry prices. Captured prices are provider observations near publication, not executed trades or exact timestamp ticks.

Live tracking shows USD price movement and directional movement from the verified baseline. Target progress is `(current-entry)/(target-entry)` and is shown only for a positive numeric target consistent with the thesis direction; the progress bar is clamped while the text retains the actual percentage. Bearish directional movement reverses price return. These are indicative price changes, not realized investment returns. Quotes with stale/invalid observation times are excluded. Optional exact date deadlines end at 23:59:59 UTC and override the existing relative horizon, preserving both original fields.

Current target comparisons, post-deadline changes and charts **never establish historical target attainment**, evaluate invalidation conditions, resolve predictions or update profile accuracy. Independent reviewer work remains deferred. Durable observation history and verified resolution against original criteria remain separate future work.

## Validation

Application regression tests include identity, source attribution, wrong-token rejection, provider outage, completed candle handling, signed snapshot forgery protection, progress math, publication/retry transport and TradingView chart cleanup. Database fixtures check legacy preservation, JSON identity validation, RLS and immutable columns. Use `npm run test:database`, `npm test`, `npm run typecheck`, changed-file ESLint and `npm run build`.

Live provider checks: the actual TypeScript adapters retrieved a JUP snapshot from DexScreener and 166 completed seven-day candles from GeckoTerminal. A separate Python probe received HTTP 403 from DexScreener, so deployment-origin checks remain appropriate. Live Jupiter/CMC requires configured keys. Kraken/Coinbase previously returned Site Unavailable HTML here. Confirm these integrations from deployed Lovable infrastructure. No live schema mutation has been performed from this environment because admin access targets a different Supabase project.
