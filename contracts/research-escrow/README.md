# THESIS research bounty escrow

**Program source and local tests, not a deployment.** The app still supports private request drafts only. No real funds have moved. Do not enable funded listings, solicit deposits, or treat the development program identifier as deployed.

This is the first on-chain increment for **bounties**. Commission drafts use the same 2% proposal; an assigned-researcher commission agreement and its settlement workflow are still to be built. Existing tips, purchases and subscriptions remain unchanged.

## Confirmed economics

- Host deposits the **gross** pool into a dedicated, program-controlled classic SPL USDC vault.
- The intended winner count, gross slot allocations and 200-bps fee are fixed and stored at funding. Up to 50 distinct eligible researchers may win; a researcher cannot occupy two slots.
- Each paid slot sends `gross - floor(gross / 50)` to its winner and `floor(gross / 50)` to THESIS: **98% / 2%**, rounded in micro-USDC.
- THESIS earns no fee on unused slots. Their full gross amounts return to the recorded host after review and appeals close, provided no dispute remains open.
- Pending awards retain their reserved funds even if unused slots are refunded first.

## Implemented instructions

| Instruction | Authorization and effect |
| --- | --- |
| `initialize_config` | The deployed program's upgrade authority initializes the canonical config once. It pins the USDC mint, reviewer, eligibility gateway and treasury. |
| `fund_bounty` | The host signs the full deposit. A canonical escrow PDA and vault are created atomically with a checked SPL transfer; an insufficient deposit rolls everything back. |
| `join_bounty` | Researcher and THESIS eligibility gateway both sign. The researcher accepts the exact funded terms hash; one canonical entry per wallet prevents repeated joins. |
| `submit_research` | The joined researcher commits a nonzero evidence hash before the deadline; the research content remains off chain. |
| `propose_award` | The host assigns or revises a fixed reward slot during review, referencing an eligible entry with submitted evidence. |
| `raise_dispute` | After host review ends, a researcher with a submitted entry may hold all unsettled funds during the 7-day appeal window. |
| `review_award` / `reject_award` | Only the pinned THESIS reviewer may revise a disputed plan, with reason hashes. Slot amounts and winning eligibility stay fixed. |
| `resolve_dispute` | Only that reviewer closes the dispute with a resolution hash. Hosts cannot override the resolved decision. |
| `claim_award` | Anyone can trigger an eligible payout, but its recipients, mint, vault and treasury cannot be redirected. The slot is settled once; both transfers are atomic. |
| `refund_unawarded` | Anyone can trigger a mature unused-slot refund, exclusively to the recorded host. No fee or pending-award funds are taken. |
| `cancel_before_entries` | The host may cancel before the deadline only while no researcher has committed an entry; the full deposit is returned without a fee. |

## Review windows and operational requirements

The source currently uses **14 days for host review** after the submission deadline and **7 further days for appeals**. Payouts and unused refunds wait until both windows finish. These windows must be displayed and accepted before anyone funds or joins a bounty. They can be changed before deployment if product policy requires different timing; they are not silently adjustable on an existing funded pool.

A dispute freezes every unsettled slot and unused amount. There is **no automatic disputed refund**, emergency drain, discretionary host withdrawal, authority rotation or external escalation in this version. Unresolved disputes can therefore keep funds locked. The production reviewer must have a reliable signing/recovery process, published response obligations and a reviewed authority model before launch. Prefer a reviewed multisig/secure signing service; no private keys belong in THESIS records, frontend configuration or source control. The eligibility gateway is a separate signer role and cannot move funds. It must attest existing authenticated THESIS account/wallet ownership and eligibility, enforce one user per bounty even across wallet changes, and reject the host/platform identities rather than checking addresses alone; the host, treasury, gateway and reviewer cannot win.

Do not reuse the existing Privy subscription billing authorization for this program. A real deployment and separately constrained signer integration are required. A program upgrade authority can change code; its governance/immutability must be reviewed and disclosed before user deposits. Configuration is initialized while the upgrade authority exists and does not have an update instruction.

Escrow and entry accounts are intentionally not closed, preserving identity/replay protection. SOL rent and network fees are separate from the USDC reward pool. Unsolicited tokens sent directly to a vault do not create reward slots and are not included in refunds; surplus recovery is not implemented. The app must never recommend manual transfers to the vault instead of the verified deposit instruction.

## Build and test

Pinned dependencies: Rust 1.89.0, Anchor libraries 1.2.1, Solana CLI 4.1.2 / platform-tools 1.54, and LiteSVM 1.6.0. Cargo and runtime npm lockfiles are committed separately from frontend dependencies.

From the repository root:

```sh
cargo fmt --manifest-path contracts/research-escrow/Cargo.toml -- --check
CARGO_TARGET_DIR=/tmp/thesis-escrow-native cargo test --locked --manifest-path contracts/research-escrow/Cargo.toml
cargo-build-sbf --manifest-path contracts/research-escrow/programs/thesis-research-escrow/Cargo.toml --features devnet -- --locked
npm ci --prefix contracts/research-escrow/tests
node contracts/research-escrow/tests/runtime.mjs
```

Use separate native and SBF target caches when building concurrently. The default build pins Circle mainnet USDC; the explicit `devnet` feature pins Circle devnet USDC. Runtime tests load the actual compiled devnet `.so` into a local Solana VM, with ephemeral test signers and fixture tokens. They test actual token CPIs, insufficient-funding rollback, maximum 50-slot allocation, unauthorized bootstrap/gateway/host/reviewer attempts, wrong recipients/mints/token programs, cancellation, duplicate/replayed actions, disputes, reviewer changes, exact fees and unused refunds. These are not real devnet transactions or an independent security audit.

No test prints or persists private keys. Generated local build keypairs stay under ignored `target/`; they are not THESIS user wallets. The identifier in `declare_id!`/`Anchor.toml` is an undeployed development identifier and is not linked to a deployment signer. Deployment must generate a properly controlled program keypair outside the repo, synchronize the public identifier, rebuild, and rerun the whole suite. Never publish that keypair.

## Remaining production work

1. Review the contract, review/appeal policy, upgrade controls, dispute recovery and USDC conservation independently. Run compute/security tests against the production feature set and actual devnet transactions with test assets.
2. Arrange reviewer/gateway signer custody and recovery, the deployment authority, and the verified treasury. Initialize the canonical config with the real deployment authority; verify every address and immutable mint. A source file or successful compilation is not a deployment.
3. Build additive request/submission/receipt/award/refund tables and RLS on the existing Cloud backend. Preserve draft IDs/data; do not activate or repurpose the old edition-purchase escrow accounting function.
4. Commit a canonical versioned terms document covering request identity, network/program/config, host, USDC mint, full brief/deliverables/judging criteria/result rights, deadline, review/appeal windows, exact gross slots, 200-bps awarded-only fee and refund/dispute policy. Prepare the deposit from the same immutable snapshot. Chain parameters and terms hash must agree with that snapshot; never trust a browser-supplied hash or status as verification.
5. Integrate Privy transaction preparation and explicit signing, gateway eligibility, researcher entry/submission, host review and reviewer dispute UX. Do not expose reviewer/gateway credentials or a generic signing endpoint. Keep private research content off chain and out of public RPCs.
6. Verify finalized transactions and resulting program-owned accounts against the pinned deployment, wallet, mint, exact deposit, snapshot, event and slot. Add durable reconciliation and unique chain-event accounting, then update public request/earnings state atomically. Neither a signature string nor an event alone proves funding or settlement.
7. Only then enable funded public listings, submissions and payout controls. No new app funding flag, private signer secret or live database migration is introduced in this PR.


## Devnet deployment preparation

Read [the devnet runbook](DEVNET.md) before deployment. `tests/devnet-proof.mjs` performs read-only network/mint/rent preflight and verifies deployed bytecode, loader ownership, ProgramData, authority and configuration. It refuses mainnet and does not authorize live funding. Verification tests run in contract CI. The public-faucet attempt in this phase was refused; no deployment or bootstrap transaction was submitted.

Actual-network testing: see [ACCEPTANCE.md](ACCEPTANCE.md) for the fixed 10-test-USDC bounty, required faucet/actor setup and staged acceptance with the original review/appeal windows.
