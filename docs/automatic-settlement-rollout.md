# Automatic settlement rollout

Target: THESIS Lovable Cloud project **zeppwpskrwjknwoevgsc**. The separate personal Supabase project is not THESIS. Do not run these instructions there.

## 1. Apply the additive migration

Before enabling automatic publication in production, run `supabase/migrations/20261005015447_automatic_settlement.sql` in THESIS's Lovable SQL editor. It adds immutable opt-in rules, a private leased work queue, append-only public candle evidence and narrowly granted worker functions. It does not rewrite existing predictions, claims, outcomes or profiles.

## 2. Deploy the worker

Deploy `supabase/functions/automatic-settlement/index.ts` and its sibling `worker.ts` as **automatic-settlement** in the same Lovable Cloud project. The function configuration in `supabase/config.toml` sets `verify_jwt=false`; the handler instead requires a strong dedicated job secret on `x-thesis-job-secret`.

In Lovable Cloud Secrets add **THESIS_SETTLEMENT_JOB_SECRET**, generated with `openssl rand -hex 32`. The Edge Function uses its built-in **SUPABASE_URL** and **SUPABASE_SERVICE_ROLE_KEY** server environment variables. Keep all three server-only. No VITE_ variable, provider key, independent reviewer or frontend service-role client is needed.

If Lovable does not deploy the function automatically from the connected repository, ask its agent to deploy the existing `automatic-settlement` function from these files, using the committed configuration. Do not recreate the database or regenerate the application.

An authenticated administrative request to the function should return `{"checked":0,"settled":0,"pending":0,"failed":0}` if there are no new automatic predictions. A request without the job-secret header must return 401. Never paste the secret into a public URL.

## 3. Activate the five-minute schedule

In `supabase/enable_automatic_settlement.sql`, replace the placeholder with the same job secret, then run it in the THESIS SQL editor. It stores the secret in Vault and schedules pg_net calls every five minutes. It refuses to replace an existing secret or duplicate an existing schedule. These are the scheduling mechanisms documented by Supabase: https://supabase.com/docs/guides/functions/schedule-functions .

Run `supabase/verify_automatic_settlement.sql`. Confirm the grants, queue and evidence table, then check the scheduler logs. A successful pg_cron run means the HTTP request was queued; also verify the HTTP response and the Edge Function logs. SQL migration/PR merge alone does not activate the worker.

## Rules and limits

New real publications can choose **Reach target before deadline** or **Meet target at deadline** for explicitly mapped BTC, ETH, SOL, ADA, AVAX, XRP and ZEC Coinbase USD products. A numeric USD target and a future valid deadline are required. If the provider does not supply a product or candle, settlement remains pending. Arbitrary contracts, meme coins and free-form predictions remain ungraded until a suitable objective rule/oracle is added.

The selection explicitly replaces free-form invalidation with the canonical **price-only** criteria before publication. The original rule, target, direction, token identity and deadline are immutable. Bullish means close >= target; bearish means close <= target. This measures completed one-minute closing prices, not intraminute touches or execution P&L.

Reach mode checks every fully contained minute from publication to the last fully completed minute before the original deadline. A recorded qualifying close settles correct; incorrect requires complete minute-by-minute coverage of the entire window with no qualifying close. Coverage advances only through complete batches. Deadline mode uses only the final fully completed minute before the deadline. Missing candles, provider errors and rate limits never become incorrect outcomes. The worker retries them, and the public resolution panel shows the pending reason.

Evidence is retained per batch; decisions are calculated inside the restricted database function, never supplied by users or inferred from the current chart. Settlements are atomic, leased, idempotent and immutable. Profile accuracy uses the existing eligible verified-record statistics. No old prediction is retroactively assigned a new interpretation or a fabricated publication price. Independent review remains deferred; existing claims and review records are preserved.

## Capacity and health

Each invocation claims at most ten jobs with five-minute leases, each historical request contains at most 299 minutes (leaving room for an inclusive endpoint in the provider’s 300-candle limit), and work is time bounded. A crashed worker recovers after leases expire. A late scheduler can catch up through successive historical batches. Backlogs and provider gaps delay settlement; there is no promise of settlement exactly at the deadline.

Inspect `thesis_private.settlement_jobs` as an administrator for due jobs, expired leases and provider errors. Only the status/note/check times are exposed through the public status function. The queue and lease tokens are inaccessible to public users. Public evidence has RLS and no public write privileges.

Pause scheduling with `SELECT cron.unschedule('thesis-automatic-settlement');` if necessary. This preserves all existing records and settled outcomes.
