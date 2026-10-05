# Privy embedded wallet integration — audit and implementation plan

Audit date: 2026-10-05. Repository main inspected at a28e9f0d96b759ddccc54162450fa8e78da884c1 (PR #27 merged). This document proposes the next implementation; no application, database, authentication configuration or payment activation has been changed.

## Findings from THESIS

THESIS uses React 19, TanStack Start, Vite and a Cloudflare Worker build. Supabase remains the identity and data provider. SessionProvider loads the current authenticated user's profile; the generated authentication middleware supplies the Supabase subject. Financial handlers also call getUser and validate the session against auth.sessions through SQL. Preserve these checks and all existing user UUIDs, profiles and purchased-edition entitlements.

The current browser wallet adapter in src/lib/solana-wallet.ts specifically reads the injected Phantom provider. WalletControl and ResearchCheckout depend on this adapter. The server wallet challenge/proof flow is independent of Phantom and verifies an Ed25519 signature over a short-lived message tied to the user's current session, origin and selected chain.

Wallet bindings are private and unique per user/network/chain and per address/network/chain. Existing purchase intents reference both buyer and creator bindings and freeze the corresponding addresses. confirm_wallet_challenge explicitly rejects changing an existing address. An embedded wallet normally has a different address: it cannot be silently substituted or assigned to an existing binding.

The checkout backend derives terms, co-signs the constrained purchase, checks the returned transaction's message and signatures, broadcasts through its trusted RPC and verifies finalized chain evidence before atomic settlement. These functions, the escrow program, 90/10 accounting and immutable lifetime edition access remain reusable. Privy supplies the user's signature; it does not replace payment verification.

A read-only request to https://zeppwpskrwjknwoevgsc.supabase.co/auth/v1/.well-known/jwks.json returned HTTP 200 with an ES256/P-256 public verification key. This establishes public-key availability, not successful Privy authentication. No private key or user access token was inspected. Production schema checks are based on migrations and the user's nine-true verification export; direct Cloud database inspection is unavailable through the connected Supabase project.

## Recommended design

Keep Supabase login. Configure Privy's custom JWT authentication using the THESIS JWKS endpoint and sub as the stable user identifier. Validate issuer/audience behavior and a fresh real user token in staging before rollout; do not infer active signing behavior solely from a published key. Privy's documentation requires requesting custom authentication access in its dashboard. Availability and commercial terms must be confirmed for the chosen app.

Create a client-side, user-owned Solana embedded wallet on explicit activation. Use Privy's secure export UI, with the user able to export without THESIS co-approval. Do not configure an application-controlled owner, a mandatory user/server export quorum or unrestricted delegated signing. Keep the user's private key out of THESIS's database, backend, logs and telemetry. Add recovery/MFA guidance and test the export path.

Mount the SDK in a browser-safe boundary beneath the existing session provider. Synchronize login, token refresh, logout and account switching using Privy's documented custom JWT authentication hook. Keep public pages available when wallet services are disabled or fail. Lazy-load wallet functionality and verify the production Worker/browser build, React compatibility, CSP and mobile browser behavior.

Introduce an embedded-wallet signer interface for message signing, signing serialized purchases and export. Select the authenticated user's embedded Solana wallet explicitly, rather than choosing the first wallet returned by an SDK. Retain server challenges and binding checks. Use signTransaction rather than a wallet broadcast helper: preserve the original backend quote signature and message, and submit to THESIS's existing constrained broadcast endpoint. Reject changed instructions, wrong addresses and lost quote signatures.

For accounts without an existing binding, prove and bind the embedded address normally. For an account already bound to another address, show a migration-required state and preserve that binding and payment recovery. A separate explicit migration must retain old records, resolve pending intents and protect old creator payout addresses. Do not modify immutable intents or replace records referenced by receipts. Account linking must use verified identities, never email matching or client metadata as proof.

The first wallet UI exposes activation, receive address/copy, export and payment verification. Real balance display remains a subsequent increment. Sending funds is a separate explicitly confirmed transaction flow. Distinguish wallet funds from research escrow balances and withdrawable earnings. Solana gas funding or sponsorship needs its own verified design; embedded wallets do not remove network fees.

## Incremental delivery and acceptance

1. Dashboard configuration and authentication proof: obtain the public Privy app ID and custom-auth access; test real Supabase JWT login, refresh, sign-out and account switching. No program deployment or live funds.
2. Embedded wallet and export: implement the SDK boundary and identity synchronization, activation, explicit wallet selection, secure export and message proof. Preserve existing bindings. Test reloads, two-account isolation, rejected export, MFA and recovery.
3. Checkout adapter: replace the Phantom-specific path with Privy signing while retaining the exact backend protocol. Test real co-signature preservation, cancelled signatures, expiration, altered transactions and pending recovery.
4. Devnet end-to-end: separately register a test deployment/asset, complete a purchase with test tokens, reconcile after browser loss and confirm exact-edition access plus 90/10 entries. Test exported-wallet portability and mobile browsers.
5. Existing-wallet migration and operational recovery: review the address transition and account deletion/recovery policies before enabling it. Mainnet activation still requires fund-handling review and withdrawal/refund validation.

The completed checkout migration does not need to be undone. Keep THESIS_CHECKOUT_ENABLED unset or false and deployment ingestion disabled throughout initial wallet integration. No new production SQL is required by this audit.

## Immediate dashboard task

Create a THESIS test app at https://dashboard.privy.io. Open User management > Authentication > JWT integration (the dashboard currently available to this project). Enable JWT authentication. Use JWT ID claim sub and the THESIS public JWKS URL above. Enable the client-side authentication environment needed by the React SDK and confirm origin, issuer and audience restrictions. Choose user-owned Solana embedded wallets with user export access; do not enable backend delegation. Supply the public App ID and whether custom authentication is available. Do not send the app secret, wallet private keys, seed phrases or any Supabase tokens.

## Primary references

- Custom auth setup: https://docs.privy.io/authentication/user-authentication/jwt-based-auth/setup
- Custom auth synchronization: https://docs.privy.io/authentication/user-authentication/jwt-based-auth/usage
- Solana sign-only transactions: https://docs.privy.io/wallets/using-wallets/solana/sign-a-transaction
- Secure wallet export: https://docs.privy.io/wallets/wallets/export
- Ownership and signing controls: https://docs.privy.io/security/wallet-infrastructure/policy-and-controls
- React installation: https://docs.privy.io/basics/react/installation
- Framework and polyfill considerations: https://docs.privy.io/basics/troubleshooting/react-frameworks
- Supabase public key discovery: https://supabase.com/docs/guides/auth/signing-keys
- Confirm current fees: https://www.privy.io/pricing
