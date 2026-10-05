# Step 2B.3 — wallet ownership and purchase intent foundation

This stage preserves existing profiles, theses, research editions, offers and entitlements. It adds four private append-only tables and authenticated server handlers. It does not enable checkout, payments, withdrawals or earnings. No program deployment, transaction signer, financial grant or demo financial activity is inserted.

## Apply in Lovable Cloud

Use the existing THESIS project's SQL editor, project **`zeppwpskrwjknwoevgsc`**. The currently connected Supabase MCP exposes a different personal project; these SQL files have not been applied to THESIS through that connection. Confirm your database backup/recovery process before applying a production migration; a GitHub checkpoint preserves source code, not database contents.

1. Run [the preflight query](../supabase/check_wallet_purchase_intents.sql). Every boolean must be true. If an object already exists or a prerequisite is absent, inspect it first; do not drop it or overwrite it to force this migration through.
2. Run the entire [wallet/intent migration](../supabase/migrations/20261005163604_wallet_purchase_intents.sql), including `BEGIN` and `COMMIT`. It is one transaction and stops on name collisions. Run it once. Nothing changes the existing thesis content, offers or access grants.
3. Run [the verification query](../supabase/verify_wallet_purchase_intents.sql). Every boolean must be true. These are structural checks; they do not prove a live wallet or on-chain purchase has succeeded.
4. Keep escrow ingestion disabled. No secret or signing key is needed to apply this migration. This rollout requires no manual wallet insertion, signature digest insertion or purchase RPC call in the SQL editor.

If any result is false, retain the result and inspect before proceeding. The local PostgreSQL-compatible regression suite passes, but correct-project Supabase advisors and live PostgREST behavior still need checking before activation.

## What is implemented

- `wallet_challenges`: five-minute server-generated messages bound to the configured HTTPS origin, Solana genesis identity, wallet, random nonce, challenge and current authenticated session. Five challenges per account per fifteen minutes.
- `wallet_bindings`: one proven wallet per account/network; the same wallet cannot silently bind to another profile on that network. Wallet replacement requires a separate reviewed recovery flow.
- `wallet_proofs`: single-use challenge consumption and signature digest. Backend Ed25519 verification must precede the service-only confirmation RPC. A digest alone is not an ownership proof.
- `purchase_intents`: ten-minute immutable snapshots of buyer, creator, verified wallets, approved deployment/asset, exact edition/offer, atomic price and fixed 10% platform fee. Recent buyer proof from the same active session is required. Identical unexpired requests are idempotent; changed request IDs, expired retries, concurrent active intents and already-owned editions are rejected. No entitlement or earnings follow from an intent.

Private tables have RLS and no direct client or service-role table grants. Browser roles cannot execute these database RPCs. Public RPC wrappers are invokers; private helpers use an empty search path. The server derives identity from verified Supabase auth, checks the user again, rejects anonymous Auth accounts and checks that `auth.sessions` still contains the matching session. Persistent proof records intentionally do not cascade away when an Auth session ends.

## Backend configuration for the later wallet UI

Leave wallet verification unconfigured until the wallet integration/devnet stage is ready; handlers fail closed. When that stage is prepared, configure these **server-only** environment names:

| Name                         | Value                                                                                                                                                                                  |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `THESIS_WALLET_ORIGIN`       | Exact canonical HTTPS application origin, with no path or trailing slash. Current Lovable origin: `https://d8472f1d-bcb1-42c9-9630-ab88d5cca1f9.lovableproject.com`                    |
| `THESIS_SOLANA_GENESIS_HASH` | Genesis hash fetched from the selected trusted Solana network RPC and independently matched to its deployment registration. Do not reuse a local/test network identity for production. |

These are configuration values, not user private keys. No quote-authority signing secret is introduced in this stage. `beginWalletVerification` and `confirmWalletVerification` are authenticated POST server functions; a future wallet adapter passes the public address and signs the returned exact UTF-8 message, then supplies the base58 signature. There is no wallet-connect UI yet. Proof explicitly authorizes neither payments nor withdrawals.

## Next stage

Persist signed orders and canonical chain evidence, add a bounded backend co-signer using approved server-selected deployment terms, and connect the wallet/checkout UI. Signing must recheck intent expiry, session, ownership, asset/deployment eligibility and prior purchase before authorizing a transaction. Backend identities and commitments must come from stored records, never browser-supplied expected fields. Reconcile finalized receipts against those records before invoking settlement.

Then run an end-to-end devnet purchase, verify exact-edition access and 90/10 accounting, test withdrawal reconciliation and obtain independent contract/security review before real funds. Account recovery, refunds and account deletion with retained financial history need explicit policies; append-only ownership records prevent silent changes and can restrict profile deletion.
