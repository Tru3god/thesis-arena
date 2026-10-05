# Solana escrow implementation and validation — Step 2B.2

This change adds code and tests. **There is no SQL to run and no production deployment to enable.** Existing approved assets, offers, purchases, profiles and research remain unchanged. No financial demo rows, deployment registrations or service-role endpoints are added. Supabase payment ingestion remains disabled.

## Program rules

Anchor 0.32.2 is pinned. Classic SPL tokens with six decimals are supported; Token-2022 transfer hooks/fees and arbitrary tokens are rejected. A release configuration must use the reviewed native USDC mint for its exact network. A local test mint is not USDC. Only the deployed program's upgrade authority can initialize the one-time configuration. The configuration fixes the quote authority, mint, treasury and chain-domain hash. There is no configuration editor, generic vault withdrawal or receipt deletion instruction.

The payer and backend quote authority co-sign the **entire Solana transaction**. The signature commits to program, instruction bytes, all accounts, recent blockhash and expiry. This is transaction co-signing, not an unsigned quote or a detached JSON signature. A future backend signer must construct/validate the complete transaction, permit exactly one purchase and optional compute-budget instructions, use only trusted immutable purchase intent records, and keep its signing key server-side. It must never sign a transaction assembled blindly by a browser.

The 144-byte order is, in order: buyer commitment (32), edition commitment (32), offer commitment (32), nonce (32), gross atomic amount (little-endian u64), expiry Unix seconds (little-endian i64). The Anchor instruction discriminator adds eight bytes. Quotes must expire in the next 15 minutes. Amounts are positive and at most 9,007,199,254,740,991 atomic units.

The future intent service must issue stable, secret-domain-separated buyer/edition commitments and persist their binding to authenticated profiles, exact editions/offers and proven wallets. Raw profile IDs must not go on-chain. The program cannot discover Supabase identities: duplicate prevention across changed wallets depends on the backend reusing the same buyer/edition commitments. Randomizing that pair per attempt would defeat it. Nonces are bound to each order, while receipt uniqueness is stronger than nonce uniqueness: one buyer/edition pair can initialize a receipt only once, including after withdrawal.

PDAs use `["config"]`, `["purchase", config, buyer_commitment, edition_commitment]` and `["vault", receipt]`. The vault is a classic SPL token account owned by the receipt PDA. Purchase transfers the exact gross amount using `transfer_checked` and creates a permanent 348-byte program-owned receipt. Platform allocation is `floor(gross / 10)`; creator gets the remainder. Manual claims require the fixed beneficiary's signature and a token account owned by that beneficiary. Each share can be claimed once; flags and CPI transfer roll back together if transfer fails. There are no keeper rights or scheduled claims yet. Rent and transaction fees are separate from the allocation; current instructions charge their signing fee payer. Product fee sponsorship remains undecided.

## Receipt verifier

The verifier requires a backend-configured trusted RPC, expected genesis hash/program/configuration and an expected purchase loaded from a server record. A browser transaction ID is only a lookup hint. It requires finalized successful execution, one canonical top-level purchase, both required signers, exact instruction account order, program-owned receipt/config, canonical PDAs, matching mint/beneficiaries/commitments/allocation/expiry and slot, actual payer/vault token balance deltas, and a finalized block reference. It ignores log text. It checks that the current vault covers unclaimed allocations and has no delegate/close authority.

It returns canonical evidence and the existing settlement RPC's arguments; **it does not call that RPC**. Evidence excludes mutable claim flags and current balance so an identical deposit can be retried after withdrawals. Before connecting ingestion, persist the authenticated intent and canonical evidence, verify the registered reviewed source/identity, and only then settle through the backend-only RPC. No caller-supplied buyer ID, expected amount, mint, deployment or RPC URL may substitute for those server records. RPC-provider trust and program upgrade governance remain material security assumptions.

## Tests

- `bun run test`: wire encoding and adversarial verifier tests, including wrong network/program/mint/wallet/amount, forged/changed receipts, missing signatures, failed/nonfinal transactions, altered token movement and stable evidence after claims.
- `cargo test --manifest-path contracts/solana/Cargo.toml`: Rust validation and matching wire-size/encoding checks.
- `cargo build-sbf --arch v1 --manifest-path contracts/solana/Cargo.toml --sbf-out-dir contracts/solana/target/deploy`: actual deployed SBF binary.
- `.github/workflows/solana-escrow.yml`: checksum-pinned Agave 4.1.2 installation, compilation and disposable local-validator tests. The validator explicitly deactivates Agave's future SBPF v0/v1/v2 deployment ban (`B8JJXCy5amZyWG9r7EnUYLwzXSXTxG7GZ1qZ1qggo83g`) to test the pinned v1 binary; a release must separately validate the target network's active features. The test script deploys only to hardcoded `127.0.0.1:8899`, creates a local test mint, purchases, runs the real RPC verifier, rejects unauthorized/repeated operations, withdraws the exact 90/10 allocations and re-verifies the original deposit. Temporary wallet files are deleted and never uploaded.

The checked-in program ID is **only for the disposable local validator**, with a deliberately reproducible test key generated by the test script. Never deploy this ID/key to devnet or mainnet. Local validator success is not public devnet validation or an independent security audit. No live payment availability is implied by CI passing.

## Next activation work

1. Persistent wallet ownership challenges, authenticated immutable purchase intents, secure co-signing, intent expiry/reconciliation and durable evidence storage.
2. Fresh devnet program ID/authority and network-specific token configuration; validate end-to-end devnet purchase → verifier → database journal → exact-edition access. Keep production ingestion disabled.
3. Review refund/remediation/recovery policy and independently review the actual program, signer and upgrade powers. Upgrade authority can replace program code; one-time configuration does not remove that power. Set reviewed multisig/upgrade/freeze policy before handling real funds.
4. Register audited deployments, then activate through a separately reviewed migration and build checkout. Manual and automatic payout UI/accounting remain a later stage; current claims alone do not reconcile database payables.

References: [Anchor accounts](https://www.anchor-lang.com/docs/references/account-constraints), [Solana PDAs](https://solana.com/docs/core/pda), [finalized transaction lookup](https://solana.com/docs/rpc/http/gettransaction), [Agave 4.1.2](https://github.com/anza-xyz/agave/releases/tag/v4.1.2).
