# Actual devnet bounty acceptance

## Confirmed starting point

Deployment workflow [38269391747](https://github.com/Tru3god/thesis-arena/actions/runs/38269391747) completed on 2026-10-12. A fresh read-only inspection on 2026-10-15 confirmed:

- Canonical Solana devnet and Circle's classic 6-decimal test-USDC mint.
- Executable program `AoMXoorC6VgFDZPCKpDw4BCnPVm4Kj2xqbWy3DYNfBJ1` and canonical ProgramData `3nmJnmFjcSYeGK1Piph9X8XrpwjsXyttc3AANCBUMmP9`.
- Deployed bytecode SHA-256 `94bee29d335f75caa48215b978570479e66cbe89198e22393410a8ca41bf7031`, matching the local artifact.
- Intended upgrade authority, reviewer, gateway, treasury and mint in configuration `7dCgUXKgbHF9WpeEzdr6cdE52nxXmtfMdbDMR1g2bCud`.
- The fixed acceptance bounty is absent; host test-USDC balance is zero. **No actual bounty funding, award payout or refund is claimed yet.**

## Current actual-network progress (2026-10-16 UTC)

The initial GitHub run submitted and finalized the 10-test-USDC deposit, then stopped because the client passed `getSignaturesForAddress` options as a third RPC argument instead of combining them in its second argument. This is a receipt-history client bug; the escrow contract and deposit were unaffected. The corrected lookup verified the **original** deposit and resumed the same fixed bounty locally, without another deposit.

- Actual current stage: **funded-and-submitted** at finalized slot `511526864`.
- Both distinct researcher entries and evidence submissions finalized successfully.
- Vault: **10 test USDC**; host: **10 test USDC** remaining from the original faucet allocation.
- Signature-verified simulations rejected wrong gateway (2012), duplicate entry/funding (0), and premature claim/refund (6014) inside the deployed program.
- Submission deadline: **2026-10-16 01:12:13 UTC** (2026-10-15 21:12:13 America/New_York).
- Review closes: **2026-10-30 01:12:13 UTC**.
- Settlement opens: **2026-11-06 01:12:13 UTC**. No actual award payout or refund has occurred.

Public finalized signatures, atomic transfer proof and simulated rejection results are preserved in [evidence/devnet-fund-submit-2026-10-16.json](evidence/devnet-fund-submit-2026-10-16.json). The original failed workflow run stays red; this separate local recovery is not described as a successful GitHub run. Merge the client fix before the next manual `propose` stage. After the deadline, use `propose`, not another new funding attempt. The same original request/PDA, terms, amount and review/appeal windows remain in force.

## Fixed test plan

This tests the existing deployed contract unchanged. Its original **14-day review + 7-day appeal windows apply on actual devnet**. Only the local VM can advance a simulated clock. There is no shortened-contract feature or immediate settlement bypass.

| Item                                     | Fixed value                                    |
| ---------------------------------------- | ---------------------------------------------- |
| Host (existing disposable test deployer) | `68KmD6RMY5BVehCFxzM9A31V7HQeKu284LWMsx5vteDS` |
| Researcher A                             | `3NMiy9k7i27NrKHWq2UxcrGb3NH3CjGP9iRnN4Cxse2n` |
| Researcher B                             | `qz6n6gosd8quVXwwJ776Hbr93HU1hgcyHL6zJ5bg1Q3`  |
| Official devnet USDC mint                | `4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU` |
| Fixed request escrow                     | `Fve4G3jTEzZWJQrVJiEoqn1KWKMi1zfH7H9PgLkf21Ko` |
| Fixed vault                              | `FzuTvvCMUNvztioxVoyaZgcffyiGQxpt8LQQDTKwDFzY` |
| Gross pool                               | 10 test USDC                                   |
| Intended winner slots                    | 3: 4 / 4 / 2 test USDC                         |
| Expected actual winners                  | Researchers A and B, slots 0 and 1             |
| Each actual reward                       | 3.92 test USDC                                 |
| THESIS test treasury fee                 | 0.08 per award; 0.16 total                     |
| Unused slot refund                       | Full 2 test USDC to the host, no fee           |

The manifest hash binds the fixed request ID, chain, program, mint, host, slot amounts, actual submission deadline, timing windows, intended winner count and expected researcher identities. Submission hashes are explicitly test evidence. The gateway signs test eligibility; this does **not** test Supabase login, actual user eligibility or application UI integration.

## 1. Obtain approved test USDC

Open [Circle's testnet faucet](https://faucet.circle.com/), select **USDC → Solana Devnet**, and use the **host wallet address** above. The faucet offers 20 test USDC per request (subject to its current limits). At least 10 is required. Do not send real USDC or mainnet SOL. This script does not create a substitute mint or bypass faucet limits.

The 10-USDC pool plus unused-slot refund is checked using actual finalized SPL-token balances and transaction receipts. Extra faucet USDC stays in the host's test wallet. No user wallet or production treasury is used.

## 2. Add the disposable acceptance actor secret

Keep the existing `THESIS_ESCROW_DEVNET_RPC_URL` and `THESIS_ESCROW_DEVNET_SIGNERS_JSON` repository Actions secrets. Add:

`THESIS_ESCROW_DEVNET_ACCEPTANCE_SIGNERS_JSON`

Its JSON object contains exactly `researcherA`, `researcherB`, `gateway`, each the existing pinned disposable test keypair's 64-byte array. The separately prepared private bundle remains outside Git. It contains no production/user-wallet credentials or reviewer key. The decoder checks the exact public identities before signing. Never paste the bundle into chat, commit it or upload it as an Actions artifact.

The host comes from the existing deployment bundle's authority signer. Each new researcher receives at most a top-up to 0.01 devnet SOL from that host for entry rent; a replay will not repeat an already sufficient top-up. Missing test USDC stops **before any write**, including those top-ups or token-account creation. The host must also hold at least 0.2 devnet SOL at the initial fund step. No faucet requests or arbitrary transfers are automated.

## 3. Run the acceptance stages on main

After this PR is merged: **GitHub → Actions → Test research bounty on devnet → Run workflow → main**.

| Stage         | When                                                                | What it verifies                                                                                                                                                                                                       |
| ------------- | ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `inspect`     | Any time                                                            | Read-only exact code/config, bank snapshot, original timing, slot accounting, token mint/owners and entries. It requires only the RPC secret.                                                                          |
| `fund-submit` | Once test USDC and actor secrets are ready                          | Creates canonical receive token accounts, funds exactly 10 test USDC, joins/submits both researchers, checks the actual funding receipt, wrong gateway, duplicate entry/funding and premature payout/refund rejection. |
| `propose`     | After the displayed submission deadline, before review closes       | Proposes two distinct winners, keeps the third slot unused and checks duplicate-winner and premature-settlement rejection.                                                                                             |
| `settle`      | At/after the displayed settlement timestamp, with no active dispute | Checks wrong-recipient rejection, pays each 3.92, verifies 0.08 fee per award, refunds the unused 2 in full, rejects replay and proves zero remaining vault balance against actual finalized transfer receipts.        |

For signed stages enter `TEST_USDC_ONLY` in the confirmation field. Funding creates a **one-hour submission window** using the on-chain clock. The same `fund-submit` run submits both researchers immediately; it does not wait an hour. Run `propose` after that deadline and within the following 14 days. Run `settle` after the additional 7-day appeal period. Exact UTC timestamps appear in the summary and receipt JSON. Starting a workflow does not mean a stage succeeded.

The fixed request/PDA is reused across reruns. No random second bounty, deadline reset, fresh deposit or overwrite of existing terms is allowed. Completed entry/submission/award/settlement operations are verified and skipped appropriately. An expired `fund-submit` window stops with an explanation rather than silently replacing the bounty; use inspection and review its state. If it fails partway through, inspect signatures/account state before retrying the same stage. Stages are serialized with deployment jobs; no run cancels a currently signing job.

## Evidence and limits

`devnet-bounty-receipts-<stage>-<run>` contains only public metadata, terms, deadlines, atomic balances, finalized signatures and tested simulation rejections. Token deltas are proven from the signed transaction's own pre/post token balances, including account ownership/mint/decimals. Missing/failed/mismatched receipts cannot pass merely because current state looks right. Rerun settlement uses finalized transaction history to prove already completed transfers; if the RPC no longer retains that history, the proof fails rather than fabricating success. Preserve the receipt artifact for review.

Invalid-operation checks use signed, signature-verified simulation and require the expected error **from this escrow program**; they do not broadcast intentionally invalid transactions or count arbitrary simulation/network failures as security passes. Negative checks are labeled as simulations, while valid payouts require finalized transactions. The compiled local VM suite also exercises this exact client's Borsh instruction data/parser against the unchanged program and completes the 10-USDC accounting plan locally.

The actual-network contract dispute path, application login/eligibility, backend reconciliation, Privy user signing, public bounty UI and production readiness are separate acceptance work. A test gateway signature is not a claim that those integrations are complete. **Real-money funding remains disabled.** Only `settlement-verified` proves this specific actual-network payout/refund path; `funded-and-submitted` and `awards-proposed-settlement-pending` are intermediate states.
