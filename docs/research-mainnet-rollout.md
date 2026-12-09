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
- Confirmed mainnet reviewer/gateway operators and program configuration.

No mainnet deployment, database migration, funding flag change or wallet transaction is performed by the UI cleanup.
