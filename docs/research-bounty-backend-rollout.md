# Research bounty backend: immutable funding links

This stage connects existing private bounty drafts to verified Solana **devnet** escrow evidence. It does not enable mainnet funding, change the deployed contract, send transactions, create signing keys, or credit application earnings. Existing commerce receipts and their fee schedules remain unchanged.

## Apply after merging

1. In the existing THESIS Lovable Cloud SQL editor, confirm the project is `zeppwpskrwjknwoevgsc`. The separately connected Supabase project `srjausujcfoyoxypgbaj` is not the app's database.
2. Run `supabase/migrations/20261016003113_research_bounty_funding_links.sql` once. It requires the existing Research Hub drafts and embedded wallet metadata migrations. It adds tables/functions and a guard to existing drafts; no records are deleted, rewritten or backfilled.
3. Run `supabase/verify_research_bounty_funding.sql`. All results should be **true**, including `funding_disabled`.
4. Deploy the application changes. Keep `THESIS_BOUNTY_DEVNET_BACKEND_ENABLED` unset or `false`. No new funding action is exposed in the Research Hub UI in this stage.

Do not enable the deployment row or backend flag yet. The separate devnet acceptance bounty still needs its proposal, review/appeal and settlement checks. This migration does not import that disposable test bounty into a user's account.

## Backend interface

`prepareResearchBountyFunding({id, revision})` requires the existing authenticated THESIS account, active session and its verified embedded Solana wallet. Both a server environment gate and the private database deployment gate must explicitly allow devnet. The server checks the genesis hash before preparing an intent. It returns a devnet program instruction, not a signed transaction or a payment result.

Preparation locks the existing draft, checks its revision, snapshots the full brief, criteria, intended winners, visibility, account IDs, deployment identities and 2% fee, and freezes it. PostgreSQL produces the exact manifest text and SHA-256 hash. Clients must hash those exact UTF-8 bytes, not reserialize its JSON. Request UUID bytes are used as the contract's 16-byte request ID. Reward slots divide the gross budget equally, allocating micro-unit remainders in slot order. Commission drafts remain private drafts; this API currently supports bounties only.

Once an intent exists, its draft cannot be edited/deleted. There is intentionally no unsafe “unlock draft” endpoint: an outstanding signed funding transaction could still finalize later. An abandoned intent remains private and unfunded; a future UI may offer copying it into a new draft with a new UUID.

`confirmResearchBountyFunding({id, signature})` is owner-only. It verifies a successful **finalized** original deposit transaction, its exact instruction/arguments/accounts and USDC deltas; canonical escrow/vault/config accounts; exact frozen terms and immutable fee/timing; pinned program bytecode and authority; and a finalized coherent account snapshot. It accepts no client-supplied status, amount, winner, mint, RPC URL or proof object. Provider URLs/errors are sanitized.

The database records a unique funding signature atomically, checks active sessions again, rejects stale/conflicting evidence, and conserves held/paid/refunded gross amounts. Retrying the same signature is safe; replacement funding signatures are rejected. Refresh uses the original signature and newer finalized state, never another deposit. RPC history must remain available; unavailable history fails closed.

Only verified funded briefs become publicly readable. Pending links and existing drafts remain owner-only. Completed research content is not stored in these tables, so the private-result setting is not bypassed.

## Lifecycle and accounting

`bountyPhase` derives awaiting funding → open → review → appeal → awaiting settlement from server timestamps and verified chain state. Disputes and cancellation have explicit states. **Settled requires every reward slot actually paid or refunded on chain and zero remaining principal.** The passage of time never fabricates a payment.

`bountyAccounting` reports observed chain allocations, using integer micro-USDC: floor(gross × 200 / 10,000) only for paid award slots; full gross for refunded slots; zero fee on held or unused slots. These figures are not a new earnings ledger or a withdrawable balance.

Windows remain 14 days of review plus 7 days of appeal after the submission deadline. Winner count and slot sizes cannot change. The decoder rejects repeated winners and platform/host identities as award recipients. All signing, submission eligibility/gateway attestations, researcher content delivery, winner-selection UI and payout/refund UI remain subsequent integration work. No gateway private key is required or stored by this stage.

## Verification

Application CI runs the new adversarial chain-verifier tests and `scripts/test-research-bounty-funding-database.mjs` alongside existing suites. Tests cover permission boundaries, frozen terms, revision checks, wrong networks/signers/accounts/code, incomplete finality, transfer mismatches, replay/stale receipts, premature settlement, exact 2% accounting, cancellation and existing-data preservation. Unit RPC fixtures are synthetic and do not claim a live deposit. The separate Solana VM and staged devnet acceptance workflows verify the compiled program and actual test transactions.

The next integration stage should add explicit signing/confirmation UI and server-attested submission eligibility on devnet, then exercise the full lifecycle. Mainnet requires a separately reviewed deployment, configuration and rollout; this migration cannot select a mainnet mint or network.
