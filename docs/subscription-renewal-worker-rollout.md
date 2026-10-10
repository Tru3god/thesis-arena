# Automatic subscription renewals

This adds a server-only worker to the existing THESIS app at `POST /api/subscription-renewals`. It reuses the existing subscriptions, paid periods, renewal agreements, restricted Privy signers and native Solana USDC. It does not change wallets, user authentication, premium purchases or creator prices. Existing data is not backfilled or recreated. Applying the migration does not start charging.

## 1. Apply the database migration in the actual THESIS Lovable Cloud project

The THESIS project is `zeppwpskrwjknwoevgsc`. Do not run this against another connected Supabase project.

1. Run `supabase/check_subscription_renewal_worker.sql`: all six booleans must be true.
2. Run `supabase/migrations/20261010010527_subscription_renewal_worker.sql` once.
3. Run `supabase/verify_subscription_renewal_worker.sql`: all twelve booleans must be true. The charging-disabled check is expected to become false only after activation.
4. Run Database Security/Performance Advisors on this project. Investigate unexpected findings before activation; local tests cannot run live advisors.

## 2. Configure and deploy with charging off

Keep existing Privy app settings, billing and policy owner quorums, billing authorization key and Solana RPC settings. The policy-management private key stays outside THESIS. User wallet private keys are never read or stored.

Add these **server-only Cloud Secrets**, never `VITE_` variables:

| Name | Initial value |
| --- | --- |
| `THESIS_RENEWALS_ENABLED` | `false` |
| `THESIS_RENEWAL_JOB_SECRET` | A new random secret, at least 32 characters (for example, 32 random bytes encoded as hex) |

`THESIS_RENEWAL_AUTHORIZATION_ENABLED=true` remains the separate user-consent setting. It does not start charging.

Merge and deploy the worker. Publish THESIS on a stable public HTTPS URL before enabling the cron job. An editor preview protected by a Lovable preview token is not a reliable scheduler endpoint. No token belongs in the scheduler URL.

The job secret authenticates the worker; it is not a wallet credential. Without it, the route returns 401 before any database/provider operation. Responses contain aggregate counts only. Do not paste credentials or request headers into chat, logs or GitHub.

## 3. Test the deployed job without charging

Use an HTTP client to POST `{}` to `https://YOUR-DOMAIN/api/subscription-renewals` with `Authorization: Bearer YOUR_JOB_SECRET` and `Content-Type: application/json`.

Expected: HTTP 200 and `chargingEnabled: false`. The job may reconcile previously submitted transactions and finish pending revocations, but must not claim or send a new payment. A missing/wrong secret must return 401. A normal user session does not authenticate this job.

Verify an existing user's permission remains authorized in Subscribe, and stopping/cancelling it queues or completes only its dedicated signer revocation. Use a separate small-price test subscription for live financial testing; never shorten an existing customer's paid period or fabricate a payment receipt to force a charge.

## 4. Enable a schedule after review

1. Set Cloud Secret `THESIS_RENEWALS_ENABLED=true` and ensure the deployed runtime observes it. The database gate is still off, so no new payment can be armed yet.
2. Open `supabase/enable_subscription_renewals.sql` locally. Replace the public URL and job-secret placeholders. The secret must exactly match Cloud configuration. Run the edited SQL in Cloud; do not commit that edited copy.
3. The script uses existing `pg_cron`, `pg_net` and Vault extensions, creates a distinct five-minute job, and enables the database gate atomically. It refuses to overwrite an existing job or named secrets. It does not alter the automatic prediction-settlement job.
4. Inspect `cron.job`, `cron.job_run_details` and `net._http_response` (the HTTP request ID is returned by `net.http_post`). Cron success means the request was queued, so check the HTTP status and worker report too. Do not expose Vault decrypted secrets.

If the necessary extensions are unavailable in Lovable Cloud, a trusted external scheduler can POST the same endpoint and header. Enable the database gate with `UPDATE thesis_commerce.renewal_worker_control SET enabled=true WHERE singleton;` only after configuring that scheduler. Do not pretend a scheduler exists merely because the Cloud flag is true.

## 5. Verify at a genuine renewal boundary

- The job can send only for an authorized, uncancelled subscription whose last paid period has ended within the past 24 hours. It never charges early or catches up multiple missed months.
- The original purchased price and recipients remain pinned; later creator price changes do not affect it. One new payment is attempted per invocation, so monitor capacity as usage grows.
- Source and recipient native-USDC associated token accounts must exist and be initialized. The worker allows exactly two `TransferChecked` instructions: 90% creator and 10% treasury. It does not create token accounts, add memo/priority-fee instructions or sponsor fees.
- The payer needs USDC in their associated token account and SOL for fees. Preflight failures are deferred for one hour without sending. Fee estimates and finalized fees must not exceed 10,000 lamports (0.00001 SOL).
- Access extends from the previous paid boundary by one month only after the exact stored transaction and signature are finalized on Solana. A successful Privy response alone never grants access.
- A signing/HTTP timeout becomes uncertain. The worker uses Privy's transaction reference lookup to recover the signature, never replays the signing POST or invents a new idempotency key. An empty lookup is not proof of failure. Unresolved attempts block all subsequent charges for that agreement and need operator reconciliation. Safety takes precedence over automatically retrying a potentially completed transfer.
- A finalized failed transfer retains its receipt and does not extend access or trigger an automatic second payment for that period. After failure or a missed 24-hour window, the subscriber can cancel and start a new subscription deliberately. Do not delete attempts or reset uncertain records to retry.
- Stopping renewal permission keeps previously paid access. Cancelling membership ends access immediately. Once a submission is armed, it is treated as in flight: cancellation stops future charges and queues provider revocation, but cannot guarantee reversal of a signing request or blockchain transfer already in progress. An in-flight receipt is reconciled without reactivating cancelled access; refunds remain a separate product decision.
- The provider policy constrains individual instructions, not a monthly on-chain allowance. Database period claims and exact message checks enforce the application's schedule; a compromised billing key is not independently bounded by a Solana monthly spending cap. Keep that key restricted and rotate/revoke compromised permissions. Strong on-chain allowances require a separate escrow/allowance implementation.

## Emergency stop

Run `supabase/disable_subscription_renewals.sql`, then set `THESIS_RENEWALS_ENABLED=false`. Keep the scheduled job running to reconcile in-flight transfers and finish revocations. A stopped database gate prevents new arming even if a deployed Cloud flag is stale. Do not delete records, receipts or existing customer paid periods.

## Validation and remaining live checks

Automated tests cover backend-only RPC privileges, both charging gates, due boundaries, leases, duplicate claims, immutable pre-submission identity, exact finalized proofs, cancellation races, failed chain execution, fee limits, insufficient funds, stale signatures, provider timeouts and client-secret isolation. Live Privy signing, public deployment, Cron and a real renewal at the agreed boundary still require verification in THESIS's actual environment. This repository cannot claim those live checks happened.

Official references checked during implementation:
- https://docs.privy.io/api-reference/wallets/solana/sign-and-send-transaction
- https://docs.privy.io/transaction-management/transactions/reference-id
- https://docs.privy.io/api-reference/transactions/external-id
- https://docs.privy.io/controls/policies/overview
- https://supabase.com/docs/guides/cron/quickstart
- https://supabase.com/docs/guides/database/extensions/pg_net
