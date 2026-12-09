# Research Hub mainnet rollout

## Current status

Research bounties remain devnet-only. Removing the wallet's diagnostic panel does not change funding networks. Premium-thesis checkout and publication Memo proofs already have separate mainnet flows; neither establishes that the bounty escrow supports mainnet.

The bounty adapter currently pins the devnet genesis, test-USDC mint, program address, program-data account, upgrade authority and bytecode hash. Its database records and transaction checks also require `solana-devnet`. Do not point the devnet RPC setting at mainnet or relabel existing devnet receipts.

## Required before enabling new mainnet bounties

1. Build and review `contracts/research-escrow` using its pinned toolchain and runtime acceptance tests. Its default build pins mainnet USDC; the `devnet` feature selects test USDC. Existing deployment evidence in `contracts/research-escrow/DEVNET.md` and `ACCEPTANCE.md` is for devnet, not a verified mainnet deployment. Identify the intended mainnet program, program-data account, bytecode hash and upgrade authority; verify these against the actual deployment.
2. Define and verify mainnet config accounts, native Solana USDC mint, treasury, reviewer and gateway authorities. Confirm who operates the gateway and review/dispute workflow. Keep secrets server-only and wallet approvals with their owners.
3. Add explicit network-specific configuration throughout funding, submission, review, award, dispute, payout and refund paths. Pin genesis and deployed program bytes for each network; never fall back between networks.
4. Apply an additive database migration to the independent production Supabase project, following `docs/live-backend.md`. Preserve existing devnet records, immutable terms and pending-transaction recovery. Do not rewrite receipt networks or move test balances.
5. Test authorization, amounts, fees, submission deadlines, review and appeal windows, dispute blocking, replay protection and receipt recovery. Verify funding, a paid award and an unused-slot refund on the intended network before general availability. Use explicit mainnet labels and real-fee review before signing.
6. Enable mainnet funding only after deployment/configuration verification. Start with an owner-approved small-value transaction and retain a switch that blocks new funding while keeping existing receipt recovery available.

## Expiry presentation

At `now >= deadline`, request cards show **Expired** and funded owner cards show **Expired · Submissions closed**. This is the submission deadline, not proof of payout, refund or settlement. Keep the actual review/appeal/settlement phase, historical network and receipt links visible. Existing server and on-chain deadline enforcement remains authoritative.

## Inputs still needed

- Intended mainnet deployment information, or an owner-operated mainnet deployment using the existing contract source and reviewed build.
- Separate mainnet eligibility-gateway setup and verified program configuration. The owner/reviewer roles are confirmed below.

No mainnet deployment, database migration, funding flag change or wallet transaction is performed by the UI cleanup.

## Confirmed owner roles (9 December 2026)

The owner confirmed `7Zc3zMPHM2poKCosBLGbKiXTtdpZ1r5dVhyy5iBe16ZL` as deployment payer, upgrade authority and dispute reviewer. This is also the previously configured THESIS fee treasury. These are intentional shared roles, not separate wallets. The eligibility gateway must use a separate server signer. Do not reuse the disposable devnet signers.

## Prepare fresh deployment identities on the owner's computer

Run from an installed checkout. Choose a **new directory outside the repository**, with an existing parent:

```sh
node scripts/prepare-research-mainnet.mjs "$HOME/thesis-mainnet-private"
```

This offline command creates fresh program, upload-buffer and gateway keypairs. It creates a private directory (0700) and key files (0600), refuses existing destinations, and prints **only public addresses and roles**. It never imports the owner's wallet or contacts an RPC, and it does not deploy anything or enable funding. Its tests use temporary keys that are deleted afterward.

Keep `program-keypair.json`, `buffer-keypair.json` and `gateway-keypair.json` private. Keep a secure backup of the program key before deployment. Send only `public-manifest.json` when providing deployment addresses; never send the keypair files or the existing owner's seed phrase. The gateway key will need a server-only secret integration, not a client environment variable or a Git commit. Keep the gateway separate from the owner's review/treasury key.

The next build must use the newly generated program address. Preserve the existing devnet source/build identity and receipts; do not replace the devnet adapter's program address globally. A reviewed mainnet build, matching VM tests, live rent/fee estimate and an owner-operated deployment/signing method are still needed before spending real SOL. Do not run the existing `devnet-deploy.mjs` against mainnet: it is intentionally pinned to disposable devnet identities.

Before initialization, verify the program-data upgrade authority matches the owner's address, the mint is native mainnet USDC, the gateway matches the generated public manifest, and the reviewer/treasury match the confirmed roles above. Config initialization pins these roles and currently has no rotation instruction. The reviewer must operate the dispute-resolution process; unresolved disputes block unsettled payouts and refunds. The existing 14-day review and 7-day appeal windows also apply to the mainnet build unless deliberately changed and reviewed before deployment.

After a verified deployment/configuration receipt, record the actual program address, program-data address and bytecode hash, implement the network-specific backend/database adapter and verify funding, payout and unused-slot refund. The public manifest alone is not deployment evidence.
