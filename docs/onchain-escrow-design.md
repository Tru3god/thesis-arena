# THESIS on-chain escrow: design and staged implementation

The product owner selected on-chain escrow on 2026-10-05. Solana remains primary; Base is additional. This replaces the unresolved payment-provider choice. Users retain their own wallets; no user seed phrases or private keys are requested. Creator earnings wait in chain-controlled escrow before manual or scheduled withdrawals.

## Current implementation: Step 2B.1 accounting, Step 2B.2 Solana implementation and Step 2B.3 wallet/intent foundation

This PR implements private deployment registration, immutable receipts, a balanced accounting journal and atomic exact-edition access grants. Step 2B.2 adds a Solana program, canonical transaction co-signing format, manual fixed-beneficiary claim instructions, a read-only finalized receipt verifier and local-validator tests. Step 2B.3 adds authenticated Ed25519 ownership challenges, immutable private wallet bindings and exact-edition purchase intents. Persistent signed orders/chain evidence, backend signing/ingestion workers, refund handling, scheduled payouts, Base and checkout/wallet UI are **not yet implemented**. See [the wallet and intent rollout guide](wallet-purchase-intents-rollout.md). Wallet proof authorizes neither payment nor withdrawal. The manual program claims are not a complete reconciled payout product. No deployed program is registered, and payment ingestion is disabled. Do not advertise payments as working after applying this migration.

| Object | Purpose |
| --- | --- |
| `thesis_commerce.escrow_deployments` | Reviewed chain/program/asset identities, source digest and ingestion switch |
| `thesis_commerce.escrow_receipts` | Exact offer/version, buyer/creator, stablecoin amount and finalized chain evidence references |
| `thesis_commerce.escrow_journal` | Escrow asset debit balanced against creator payable and platform revenue credits |
| `settle_research_escrow_receipt` | Service-role-only transactional ingestion of a verifier's validated receipt |
| `my_research_purchases` | Authenticated buyer's latest 100 actual receipts; no other buyer's records |

The settlement database function is **not a blockchain verifier**. It trusts the future backend verifier to supply genuine finalized chain evidence. A proof digest is an evidence-integrity reference, not proof by itself. Its execution permission is restricted to the backend service role, and registered deployments must be explicitly enabled before it accepts new receipts. Do not connect this RPC directly to user input or expose a public endpoint that merely forwards submitted receipt fields. New deployments and activation require a separate reviewed migration after contract and verifier validation.

Database checks ensure the offer's exact stablecoin asset and amount match the deployment, retain the version sold, prohibit crediting a chain event twice, prohibit reusing an escrow deposit reference, and prohibit a second purchase of the same edition by the same profile. Receipt retries with identical fields return the existing ID without new journal entries or grants. Changed fields for a consumed event are rejected. The transaction serializes on the buyer profile and either records receipt/journal/access together or rolls back all three. Deferred constraints require complete, balanced receipt accounting by transaction commit. Clients and the service role cannot INSERT/UPDATE/DELETE these private financial tables directly. Step 2A's unrestricted service-role entitlement INSERT is revoked; previous access records and creator upgrade grants remain intact.

All arithmetic uses integer atomic units. Platform share is `floor(gross / 10)`; creator share is the remainder. For 10 USDC this is 1 USDC platform and 9 USDC creator. Indivisible dust is assigned to the creator. The TypeScript allocation helper uses BigInt and returns strings; the database independently recomputes both shares. Journal entries are gross escrow asset, negative creator payable, negative platform revenue, summing exactly to zero. An earned payable is **not** proof of a withdrawal or current spendable wallet balance. Future withdrawals, refunds and adjustments need their own append-only journal events; never edit old earnings or infer funds from localStorage or database rows without chain reconciliation.

## Solana program and verifier

The program source is `contracts/solana/src/lib.rs`; its wire format and read-only verifier are `src/lib/solana-escrow-protocol.server.ts` and `src/lib/solana-escrow-verifier.server.ts`. See [the implementation and test guide](solana-escrow-testing.md). A program-derived authority controls the SPL USDC vault; it has no private key and can authorize transfers only through program rules. Follow [Solana's PDA documentation](https://solana.com/docs/core/pda). A signed order binds the network identity, program address, order nonce, immutable offer/version commitment, payer wallet, creator beneficiary, mint, gross atomic amount, fixed fee and expiry. Server signing keys authorize only checkout terms; they are not user wallet keys or unrestricted vault spend keys.

The purchase instruction must validate the quote/signature, mint and token program, source authority, vault authority, exact transferred amount, order expiry and nonce. It must create a unique purchase/deposit record and prevent paying the same buyer/edition twice. Balance changes or arbitrary log text alone are insufficient evidence of a successful purchase. The persistent program-owned receipt and actual successful instruction execution must agree. Public on-chain identifiers should use domain-separated commitments instead of exposing private account data or raw profile UUIDs.

Wallet-to-profile binding must be proven through a domain-bound, single-use, expiring signature challenge. A buyer cannot submit someone else's transaction to gain access. The signed checkout order binds its wallet to the authenticated purchase intent; the verifier resolves that binding from server records, not a buyer-provided profile ID. Exact canonical encoding and domain separation must be specified/tested before signing orders; JavaScript JSON alone is not a cross-chain signing format.

A finalized verifier must fetch from a configured trusted Solana RPC endpoint, verify genesis/network identity, require finalized successful execution (`meta.err` absent), decode the audited program's purchase instruction/receipt, validate account owners and canonical vault/receipt derivations, compare all signed order fields and observed asset transfers, and reject mismatches or reused receipts. Use [getTransaction](https://solana.com/docs/rpc/http/gettransaction) with an explicit finalized commitment; a hash supplied by a browser is only a lookup hint. RPC URLs, expected program IDs, token identifiers and finality settings are backend configuration, not client parameters. Persist canonical evidence separately with its digest and block/slot reference before invoking settlement. Reconcile unexpected/duplicate deposits instead of inventing earnings or ignoring real funds.

## Base contract

Implement an equivalent Base contract and receipt adapter after Solana. Bind the EVM chain ID, contract address and native approved stablecoin address. Use tested token-transfer and reentrancy protections, deterministic order commitments, buyer authorization, replay prevention and fixed-beneficiary withdrawal rules. The verifier must inspect the correct contract's receipt/event and token movement, require successful execution and an explicitly specified canonical/finalized chain policy, and detect block replacement. No bridge between Solana and Base is required for launch: earnings and payouts remain separately accounted by chain and asset.

## Manual and automatic withdrawals

Creators register and verify a payout wallet. Manual withdrawal is creator-authorized. Automatic payouts use a creator opt-in configuration with destination, asset/chain, minimum settled balance, schedule and revocable permissions. A keeper may trigger a permitted payout but cannot change its beneficiary or exceed its on-chain allowance. A scheduler submits transactions; contracts do not run on a wall-clock timer by themselves. Setting a profile flag or Supabase Cron job alone is insufficient authorization to spend escrow funds.

The program must enforce settled balances and prevent repeat withdrawals. Keep recipient verification separate from editable profile fields. Destination changes require fresh ownership proof and an explicit policy for pending payouts. Receipt ingestion and withdrawal reconciliation must survive retries, worker restarts and provider outages. Confirmed chain movements are the financial source of truth; Supabase supplies queryable access and accounting records. No service-role database key authorizes arbitrary on-chain spending.

Network fees remain separate from the fixed 90/10 purchase allocation. Who pays or sponsors those fees, the minimum withdrawal balance, the withdrawal schedule, and refund/bounty settlement rules must be set before enabling their flows. Do not silently deduct additional fees from creators' stated 90% share.

## Activation criteria

1. Specify and implement wallet proof, signed-order encoding and purchase intent lifecycle, including expiry, retries and rejected/extra deposits.
2. Build Solana program with pinned dependencies and test adversarial scenarios on a local validator/testnet. Repeat equivalent validation for Base; never reuse devnet/testnet token identities for mainnet.
3. Implement real chain verifiers and evidence persistence. Test wrong chain/program/mint/buyer/amount, failed/nonfinal/replaced transactions, forged logs, duplicate nonces and repeated event delivery.
4. Define refund, account-remediation and recovery handling; keep purchased editions accessible without editing originals. Define bounded admin/upgrade/emergency powers and document them. Escrow does not automatically remove administrative control or legal obligations.
5. Obtain independent security review of fund-handling contracts/programs and signing/keeper authority. Review actual database advisors and operational recovery on the correct project.
6. Register reviewed deployments with immutable source/identity references, then enable ingestion through a reviewed deployment migration. No deployment or private key is supplied in this PR.
7. Connect checkout and creator dashboards only after an end-to-end testnet purchase produces a genuine receipt, correct journal and exact-edition access. Validate payouts separately before enabling them.

The existing independent *prediction outcome* reviewer remains deferred, as requested. Contract security review is a different requirement for handling funds.
