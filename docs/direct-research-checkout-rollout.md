# Direct USDC research checkout

Production uses independent project **`srjausujcfoyoxypgbaj`**. See
[the live backend record](live-backend.md). The former Lovable project
`zeppwpskrwjknwoevgsc` is historical; do not apply current changes there.

## Existing independent backend

The direct-checkout objects already exist. Do not rerun the original creation
migration over them. Before enabling checkout:

1. Run `supabase/verify_direct_research_checkout.sql`. The December restore left
   some public-schema grants broader than intended, even while internal settlement
   functions retained their service-only grants. Do not treat the runtime gate as
   a replacement for correct database permissions.
2. Apply `supabase/migrations/20261207111625_repair_research_checkout_permissions.sql`
   once using the normal migration process, then rerun verification. Every result
   must be true. This grant-only repair preserves records, RLS policies, function
   bodies, prices, wallets and pending receipt reconciliation.
3. Configure the **server runtime** `THESIS_TIPS_SOLANA_TREASURY` with the platform's
   public Solana receiving address. No private key is required. The buyer, creator
   and treasury must be three different wallets; review the actual recipients in
   the quote before approving a payment.
4. Set **server runtime** `THESIS_RESEARCH_CHECKOUT_ENABLED=true`, save and deploy.
   This permits explicitly approved native Solana USDC checkout. The tipping flag
   does not control research checkout. Enabling checkout does not enable renewal
   automation or authorise recurring deductions.
5. Complete the live acceptance checks below. Disabling the flag stops new quotes;
   verification of already submitted payments remains available. Do not pay again
   solely because receipt recording or access refresh is delayed.

## Fresh backend only

If installing into an empty destination, use the original direct-checkout preflight,
creation migration and verification in their migration order, then apply the later
repair and configure runtime settings as above. Preserve the existing production
backend; do not restore a backup over live users or records.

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


## Live permission checkpoint — 7 December 2026

The grant-only repair was applied to independent project `srjausujcfoyoxypgbaj`
and recorded as migration `20261207111625`, `repair_research_checkout_permissions`.
The source filename uses that recorded version. All 16 expanded verification checks
passed afterward. Before/after hashes matched for the three existing payment rows,
entitlement grants, memberships, paid periods and checkout function bodies.
Do not rerun the creation migration or this completed repair on that project.
Runtime activation remains a separate Cloudflare configuration step.

After a confirmed checkout or subscription cancellation, the client invalidates the
protected-proof query as well as the protected research query so current access is
rechecked. The backend remains the authority for proof snapshot access.
