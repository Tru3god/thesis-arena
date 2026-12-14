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
- Private gateway configuration and verified program initialization. The public gateway and program identities are recorded in `contracts/research-escrow/mainnet.public.json`; the owner keeps the keypairs.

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

## Separate mainnet build and public artifact

The owner supplied the generated public manifest. The mainnet program is `D7VcqrxuqnxZ1NhnpQ3Pz5vGjdrWv8dczJUk6Kb2uAKS`, with gateway `3AAgKg8ZiECEzdkbMoFbaD1yjzN1BHF2CCfmN99Ca6AG`. Only the public manifest is committed. Keep the matching private keys on the owner's computer; do not regenerate them.

Use the explicit Cargo feature `mainnet` for this identity. The existing `devnet` feature keeps the existing program identity and test mint. Enabling both features is a compile error. The research-escrow workflow builds each in a separate job and runs the common local-VM lifecycle checks against that job's program and mint. The additional legacy-client data/parser scenario remains devnet-only; it is not presented as verification of a mainnet application adapter.

Only after mainnet VM tests pass does CI publish `research-mainnet-build`, containing the `.so`, `build.json` (source commit, actual byte length, SHA-256 and derived program-data address), the completed VM evidence bound to the binary checksum, and the public manifest. No keypair files, RPC secrets, deployment command or signing capability are included. The packager requires completed mainnet VM evidence with the pinned program and native-USDC identities, exact byte length and SHA-256. The local VM must finish its token lifecycle checks before it writes this evidence. Raw-byte searches are not a reliable identity check for optimized machine code. These checks supplement the VM tests; they are not an independent contract audit or live-network settlement proof.

Download the artifact from a successful workflow run for the reviewed source commit. From an updated installed checkout, inspect its rent requirements without signing:

```sh
bun contracts/research-escrow/tests/mainnet-budget.mjs /path/to/thesis_research_escrow.so
```

The checker pins the full mainnet genesis, refuses transaction submission and fails if the program or upload buffer already exists (those require receipt/recovery verification first). It reads current rent exemption amounts for the actual binary size, the source wallet's balance, program and buffer existence. Its output separates retained account rent from a conservative peak including the temporary buffer. **Transaction fees are not included**, so it is not a final funding quote. RPC access failures leave the quote unestablished. An optional `THESIS_ESCROW_MAINNET_RPC_URL` stays private; provider error text and URLs are not printed.

The owner uses Jupiter Wallet. Do not ask for its private key or seed phrase, or assume that its public address is a Solana CLI signer. The owner-operated signing method still needs to be established. If a temporary local deployment payer/authority is needed, propose its scope, exact funding requirements and transfer/initialization sequence for owner review before creating or funding it. The intended final upgrade authority, reviewer and treasury remain the confirmed Jupiter address.

## Prepared mainnet fee policy — 14 December 2026

This branch prepares a new mainnet binary; it does not deploy it or enable live
funding. The submitted build continues to describe Research Hub escrow as devnet
only. The organiser's policy on changing a linked app after submission is still
unconfirmed. Preserve the submitted revision separately from this preparation.

The proposed mainnet platform fee is **1% of awarded gross USDC, capped at 0.10
USDC per funded bounty across all its slots**. It is deducted from each successful
award; it is not an additional funding charge. The host funds the gross budget,
and the researcher receives their gross slot less its fee. Network fees and
account rent remain separate. Cancelled bounties and unawarded/refunded slots
incur no platform fee.

All arithmetic uses USDC's six-decimal atomic units. Each slot reserves a share
of the bounty cap proportional to its original gross allocation:

```text
slot fee = min(floor(slot gross × 100 / 10000),
               floor(slot gross × 100000 / original bounty total))
```

Amounts are rounded down independently to micro-USDC. Thus total collected fees
can be slightly below the cap, never above it. A refunded share is not charged or
redistributed to paid slots. Fees are independent of claim order, and splitting a
bounty into more winners cannot multiply the cap. For a single winner: 1 USDC
costs 0.01, 5 costs 0.05, and 10 or more costs at most 0.10 USDC. A 100 USDC bounty
with two equal slots reserves 0.05 USDC per slot; paying only one and refunding the
other collects only 0.05 USDC.

The legacy/default and devnet program retain their 2% terms, preserving existing
devnet receipts. The mainnet build uses 100 basis points. Existing frontend
previews, terms hashes, parsers and receipt verification remain devnet-specific;
they must not be reused for mainnet. Before activation, implement a separate
mainnet application adapter that verifies both the rate and bounty-wide cap and
shows accurate net rewards. Any UI change requires the repository's preview
approval workflow.

The new binary needs fresh native and compiled-VM verification, a newly bound
artifact digest and a fresh rent estimate. Earlier PR #113 binary hashes and rent
figures are historical and cannot authorize deployment of this changed binary.
Mainnet deployment, configuration signing, application integration, full live
fund/award/refund acceptance and judging-policy clarification remain release
gates. No mainnet escrow completion is claimed.
