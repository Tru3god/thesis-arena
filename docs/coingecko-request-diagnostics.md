# CoinGecko request diagnostics

When publication or settlement cannot fetch Analyst evidence, the shared adapter
emits one server warning named `coingecko_verification_failed` per failed request.
The existing user-facing error and pending-on-provider-failure behavior stay intact.

The warning contains only these fields:

| Field       | Meaning                                                                              |
| ----------- | ------------------------------------------------------------------------------------ |
| `provider`  | Always `coingecko`                                                                   |
| `endpoint`  | `coin_ohlc_range`, `token_pools`, `pool_identity`, `pool_second_ohlcv`, or `unknown` |
| `status`    | Actual HTTP response status, or `null` when no response was received                 |
| `failure`   | `http_error`, `timeout`, `network_error`, or `invalid_json`                          |
| `elapsedMs` | Elapsed request/response parsing time                                                |

No raw URL, query parameters, coin ID, token/pool address, credentials, headers,
upstream body, exception message, thesis ID or protected research is logged.

After the web deployment, open Cloudflare's live Worker logs and retry the saved
draft once. Find the warning associated with that publication request. A status
of 401/403 points to authentication or endpoint access; 429 points to rate/quota
limits; 5xx points to a provider failure. Use the actual status and provider
dashboard to diagnose the cause rather than assuming that every failure is a bad
key. A timeout or network error can have `status: null`; a received 200 response
with unreadable JSON is recorded as `invalid_json`.

The shared source also supports Edge Function logs when that function is separately
deployed. Merging/deploying the web application does not itself deploy Supabase
Edge Functions. No database migration, secret change, worker invocation or
settlement-policy change is required by this diagnostics patch. Do not bypass the
publication preflight, force outcomes, or shorten the 48-hour confirmation delay.
