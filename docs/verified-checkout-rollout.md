# Step 2B.4 — verified Solana checkout integration

This stage adds real-record research editions/offers, creator publishing, Phantom wallet message verification, purchase review, constrained backend co-signing, recorded submissions and finalized receipt reconciliation. It does **not** register a deployment, generate keys, enable purchases or move production funds. Earnings and reconciled withdrawal UI remain unavailable.

## Apply the inactive migration

Use the THESIS Lovable Cloud project **`zeppwpskrwjknwoevgsc`**, not the separate personal Supabase project. The connected Supabase tools do not have permission to inspect/apply changes or run advisors on THESIS. The SQL and regression checks were verified in an isolated PostgreSQL-compatible database; production advisor and live PostgREST checks remain to be performed on the correct project.

After merging, confirm the database backup/recovery process and then:

1. Run [the preflight query](../supabase/check_verified_checkout.sql). All booleans must be true. If an object already exists, inspect it instead of deleting or overwriting it.
2. Run the complete [CLI-generated migration](../supabase/migrations/20261005171144_verified_checkout.sql), including `BEGIN` and `COMMIT`, once.
3. Run [the verification query](../supabase/verify_verified_checkout.sql). All booleans must be true. These checks do not prove a live wallet or paid purchase succeeded.
4. Leave `THESIS_CHECKOUT_ENABLED` unset or `false` and leave deployment ingestion disabled. No signing key is needed to apply this migration. Do not manually insert financial events, evidence or grants.

Existing tables, published thesis content, profiles, offers and access grants are preserved. Creator listing wraps the existing ownership-checked edition/offer functions in one transaction. A failed offer rolls back the new edition; identical request IDs are idempotent. Original theses stay public. Premium content is read only through the existing owner/entitlement RPC, and every purchased edition retains its lifetime access independently of newer editions.

## Wallet UI

The owner dashboard and published thesis edition section expose the signed-in account's wallet. Initial support is Phantom's injected Solana provider; on mobile, open THESIS in Phantom's browser. Other wallet adapters and Base are later stages. No seed phrase or user private key is requested. Connecting a wallet is separate from signing an ownership message, and signing that message does not authorize a transfer. Different-wallet replacement remains blocked pending the account recovery policy.

Wallet verification requires the two server-only settings from [Step 2B.3](wallet-purchase-intents-rollout.md): `THESIS_WALLET_ORIGIN` and `THESIS_SOLANA_GENESIS_HASH`. Use the **full** genesis hash returned by the trusted RPC, not Wallet Standard's shortened chain identifier. Leave wallet verification unconfigured until that network is selected. A frontend wallet with a recently proven address can reuse its current session's proof; the database independently enforces proof freshness.

## Checkout architecture

- Immutable `checkout_orders` freeze the exact intent, canonical order commitments and order digest. Domain-separated HMAC commitments hide raw profile/edition/offer UUIDs from the public transaction and keep the buyer/edition receipt PDA stable across retries.
- `checkout_authorizations` retain each backend co-signed transaction and blockhash/expiry height. No browser input chooses a program, destination, asset, amount, fee split, source account, network or expected order. A maximum of five authorizations exists per intent. Refreshing a stale blockhash retains the exact order and receipt PDA.
- The backend reads and validates the actual program config and genesis identity. It requires an enabled registered deployment with an audit reference, the approved six-decimal asset, the matching quote authority and the original stored order. The canonical chain domain remains `SHA256("THESIS_CHAIN_V1:" + fullGenesisHash)`, matching the existing program test protocol.
- The buyer reviews the exact price/wallet and estimated Solana transaction fee plus account rent separately, then signs. `submitCheckout` accepts only the exact previously authorized transaction message with both real signatures. It uses the server's trusted RPC with preflight enabled and records the signed submission before broadcasting.
- Private `checkout_submissions` survive browser loss or a network timeout. The owner sees pending transaction signatures from the database, supplemented by local signature hints saved before sending. These hints never grant access. Finalized evidence comes from `verifySolanaReceipt`, not the browser; the transaction's blockhash must have a stored authorization.
- `checkout_evidence`, the old balanced journal, receipt and exact-edition entitlement commit in one SQL transaction. Changed evidence, another buyer's intent and consumed receipts are rejected; exact retries do not grant twice. A newly authenticated session can reconcile its account's earlier payment after the original checkout expires. Verification is limited to twelve checks per account per minute.

Reconciliation remains available when new checkout signing is switched off. Ingestion may reject a newly verified payment while disabled; retain its submitted signature and immutable order for an operational reconciliation decision. Never encourage another payment merely because the previous response was lost.

## Later devnet deployment and configuration

Do not enable mainnet as part of this rollout. Before a public devnet test, prepare a reviewed program deployment, its initialized config, a separate approved **test** asset and matching offers, an immutable deployment registration and a trusted network RPC. Do not replace the existing native mainnet USDC asset with a test mint, insert test earnings into the production project or reuse the known local-validator program ID/test keys.

These backend environment names are deliberately unset by this PR:

| Name                             | Purpose                                                                                                           |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `THESIS_CHECKOUT_ENABLED`        | Explicit switch for new signing/submission; default disabled                                                      |
| `THESIS_ESCROW_DEPLOYMENT_ID`    | Reviewed immutable deployment row selected by the server                                                          |
| `THESIS_SOLANA_RPC_URL`          | Trusted HTTPS JSON-RPC endpoint for the selected network                                                          |
| `THESIS_SOLANA_QUOTE_SEED`       | 32 cryptographically random secret bytes as 64 lowercase hex characters, matching the initialized quote authority |
| `THESIS_CHECKOUT_COMMITMENT_KEY` | Different, cryptographically random 32-byte secret as lowercase hex; protects opaque stable commitments           |

Never put either secret in `VITE_*`, frontend code, the SQL editor, GitHub or a chat message. These are bounded THESIS backend signing/commitment secrets, not user wallet keys. Keep recoverable secure backups and define rotation/recovery before activation. Rotating the commitment key without a coordinated deployment/mapping policy changes receipt PDAs and can defeat stable duplicate prevention. The quote key can authorize research purchases; it cannot replace the fixed creator/treasury or freely withdraw the vault. Program upgrade/emergency authority still needs its separately reviewed policy.

The checkout UI intentionally remains disabled if configuration is absent. A separate reviewed deployment/activation migration is required. Verify actual live RPC grants, Supabase advisors, Worker runtime crypto and wallet methods in the selected test environment. Run a real devnet purchase through the app, close/reopen the browser and recover the submitted payment, confirm the 90/10 journal and exact-edition access, repeat delivery, and test refunds/withdrawal reconciliation before considering real funds. The local validator tests exercise actual program transfers with the constrained server co-signer, but do not substitute for a live Lovable Cloud/devnet test.

## Remaining work

A scheduled receipt reconciliation worker, reconciled manual/automatic withdrawals, refund rules, pending-fund/account-deletion recovery, creator upgrade-grant UI, additional wallet adapters and Base are still separate stages. Pending payments currently require the owner to use **Check transaction**. Independent fund-handling security review and operational recovery validation precede mainnet activation. The independent prediction outcome reviewer remains deferred.
