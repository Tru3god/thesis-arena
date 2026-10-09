# Direct USDC research checkout

Apply to the actual THESIS Lovable Cloud project `zeppwpskrwjknwoevgsc`. The connected standalone Supabase project is different; do not apply there. Preserve the existing database and take a checkpoint/backup before running the migration.

1. Open `supabase/check_direct_research_checkout.sql` in GitHub, click **Raw**, copy all and run it. Every result must be true. Inspect any false result without replacing tables.
2. Run `supabase/migrations/20261009220518_direct_research_checkout.sql` once.
3. Run `supabase/verify_direct_research_checkout.sql`. Every result must be true. Run available security advisors and investigate new findings.
4. Merge/sync the frontend after SQL. Checkout remains off until the next step.
5. Add the **server** secret `THESIS_RESEARCH_CHECKOUT_ENABLED` with value `true`. Reuse `THESIS_TIPS_SOLANA_TREASURY` and the working Privy/Solana configuration. No new private key, seed phrase or signing secret is needed. Disabling this flag stops new checkout; verification of pending payments remains available. Tipping's enable flag does not control research checkout.

## What this enables

- **Unlock thesis**: one explicitly approved native Solana USDC transfer, split 90/10 in a single transaction. Finalized backend verification grants lifetime access to the purchased original Premium version through existing entitlements. It never buys a Super Thesis or automatically grants future editions.
- **Subscribe**: one month of Inner Thesians access from database verification time, using the selected immutable plan. The dialog explicitly says this payment does **not** authorize future deductions. Automatic renewal and recurring signer permissions are not implemented here. They are the next stage.
- **Cancel subscription** on the creator's profile: removes membership/access immediately. Purchased Premium originals remain accessible. Already-sent transfers are reconciled, not silently refunded; cancelling a pending membership prevents late payment proof from reactivating it.
- The creator and platform receive funds directly into their wallets. No custodial THESIS balance or new escrow is introduced. Historical escrow tables remain disabled and unchanged. Financial receipts are participant-only; full quotes and fingerprints stay backend-only. The private Earnings dashboard still summarizes tips; purchase/subscription reporting will be integrated separately.

## Live acceptance checks

Use consenting test accounts with enough real native Solana USDC and SOL for network fees. The automated suite uses an isolated test database, never demo financial records in production.

1. Publish a Premium Thesis and set a creator subscription price. The creator must first open their THESIS Solana wallet.
2. As a different signed-in user, open **Unlock thesis**. Review the exact price, 90/10 split, wallet recipients, SOL fee and any token-account creation cost. No transfer happens until **Confirm and pay** and the official wallet approval.
3. After finalization, verify both USDC transfers in the explorer, the full thesis unlock, and the receipt. Sign out: private content disappears. Sign back in: lifetime access remains.
4. Subscribe from another profile. Verify access to both Premium and Super theses, the real public count, and the member-only list. Check that the paid period is one calendar month. No recurring deduction should occur in this phase.
5. Cancel: membership and protected subscriber access disappear; any independently purchased Premium original remains available. The subscription list is no longer readable.
6. Close/reopen the payment dialog while verification is pending. It should retry verification only, not automatically send again. The local recovery record stores only the payment ID/signature. For a pending membership created on another device, **Check subscription payment** can recover its receipt using the signature from wallet history. Closing a quote without sending leaves a pending subscription: cancel it before beginning a new subscription checkout.
7. Test insufficient USDC/SOL, a rejected wallet request, stale creator pricing, a failed transaction and a mismatched signature. No access is granted from a quote, browser confirmation, pending proof or failed payment. Keep the signature if database recording is unavailable and retry verification rather than paying again.

A cleared browser storage record can be recovered from transaction history and the participant-visible payment record. Do not treat a missing receipt as proof that no transaction was broadcast. Already downloaded research cannot be recalled after cancellation.

## Backend boundary

The server binds the logged-in payer, actual immutable offer/plan, verified embedded wallet addresses, canonical native USDC mint, exact integer split and unique checkout memo. The database rechecks price/author/session/wallet relationships and creates pending membership atomically. Only the trusted backend can settle after checking the finalized transaction's full message fingerprint, payer signature, recipients, transfer amounts and absence of additional instructions. A unique signature and locked receipt make retries idempotent. Receipt and access/paid-period changes commit together.

No key export, THESIS login, wallet creation or recurring permissions change. Fees, prices and receipts are actual database/chain records. Base and recurring payments remain future stages.
