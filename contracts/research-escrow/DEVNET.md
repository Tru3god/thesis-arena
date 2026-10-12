# Devnet deployment runbook

**Test-only preparation. No escrow deployment or test-USDC payment has completed yet.** The app remains private-draft-only and live funding stays disabled. These scripts only read public chain data; they do not initialize accounts or move funds.

## Current blocker

The official devnet RPC is reachable. The devnet genesis hash and Circle's classic, initialized, 6-decimal devnet USDC mint were checked. The disposable test deployer is:

```text
68KmD6RMY5BVehCFxzM9A31V7HQeKu284LWMsx5vteDS
```

The disposable test deployer received **5 devnet SOL**, verified at finalized slot 510080279. The rebuilt 406,168-byte devnet binary has SHA-256 `94bee29d335f75caa48215b978570479e66cbe89198e22393410a8ca41bf7031`; rent preflight estimated **4.329217040 test SOL**, including a 0.2 test-SOL reserve. Its controlled public program ID is `AoMXoorC6VgFDZPCKpDw4BCnPVm4Kj2xqbWy3DYNfBJ1`.

A deployment was started with an explicit disposable buffer (`8knw8X92mvJwJ4two5vg8r5aVk6BtCgakoepaqWirn3V`), but public RPC rate limits/connectivity prevented verification. **Deployment completion and configuration initialization remain unconfirmed.** Inspect this existing buffer/program and the deployer's current balance before retrying; do not assume the full 5 test SOL is still available or allocate a second buffer blindly. No test-USDC settlement has been verified. The synchronized source passed 15 native Rust tests, the Solana VM suite and 8 read-only verification tests.

The disposable deployer credential was generated outside the Git repository with restrictive permissions. It is only for this test session, not a production authority or THESIS user's wallet. Never commit, email, paste or log private signer files. If these temporary credentials are lost, restart with a new disposable test deployment rather than attempting to reuse its public address for production.

## Helius check through GitHub Actions

Save the complete Helius **devnet** endpoint as the GitHub repository Actions secret `THESIS_ESCROW_DEVNET_RPC_URL`. Do not paste it into chat, committed files, workflow inputs or frontend configuration.

After this PR is merged, open **GitHub → Actions → Research escrow checks → Run workflow**, select **main**, and run it. The manual run rebuilds/tests the devnet artifact, then uses the secret only in the read-only inspection step. Ordinary pull-request/push checks do not use the secret. The job summary reports `deployment-pending`, `deployed-bootstrap-pending`, or `deployed-and-configured`; a green inspection does not mean deployment or settlement succeeded. A missing secret, wrong network/mint, wrong buffer authority or mismatched deployed bytecode fails the check. Logs/summaries contain only public metadata, never the endpoint or raw provider errors.

At finalized slots 510082987–510082989 the program was absent, its explicit buffer existed, and the test deployer had 2.935657720 SOL. A subsequent bounded CLI retry stalled and was terminated after 180 seconds; inspect current chain state before resuming. Do not treat this historical balance as current.

**This is an inspection workflow, not a deployment workflow.** GitHub cannot read an Actions secret back into the local deployment environment, and the disposable authority/program/buffer signers have not been uploaded to GitHub. Resuming deployment needs the configured RPC and the existing controlled test signers together in a secure deployment environment. Never use a THESIS user's wallet key, commit signer files, or expose the RPC secret through Actions artifacts/logs. Bootstrap and actual test-USDC acceptance remain pending.

## 1. Read-only preflight

Install the pinned test dependencies and build using the explicit devnet feature:

```sh
npm ci --prefix contracts/research-escrow/tests
cargo-build-sbf --manifest-path contracts/research-escrow/programs/thesis-research-escrow/Cargo.toml --features devnet -- --locked
node contracts/research-escrow/tests/devnet-proof.mjs preflight --deployer 68KmD6RMY5BVehCFxzM9A31V7HQeKu284LWMsx5vteDS
```

The tool checks the canonical devnet genesis hash, official USDC mint owner/decimals, finalized deployer balance, binary hash and current rent estimates. It reports `testSolReady`; it does **not** claim a program is deployed or authorize production funding. An HTTPS custom RPC can be supplied through `THESIS_ESCROW_DEVNET_RPC_URL` in the command environment. Keep API credentials outside Git/frontend configuration; the tool does not print the endpoint or raw provider errors and does not follow redirects or retry rate limits.

## 2. Establish controlled test signers and synchronize the program ID

For a repeatable deployment, retain a separate deployer/upgrade-authority signer, program signer and buffer signer in secure local storage **outside the repository**, with directory permissions 700 and file permissions 600. For this disposable session the existing test deployer is already available to the deployment environment; don't request or send a user's wallet key. Reviewer and eligibility-gateway signing identities must be separately arranged, along with a test-only treasury. Use test signers, not existing Privy billing authorizations or user wallet credentials.

Use the official Solana CLI/key-management tooling, with silent key generation. `solana-keygen new --silent --no-bip39-passphrase --outfile <secure-test-file>` prevents mnemonic output. Do not overwrite existing signer files. Do not use the generated test signers for mainnet.

The program identifier in source is still an **undeployed development identifier**, not an owned deployment account. Read the actual program signer's public key with `solana-keygen pubkey <secure-program-file>`, synchronize `declare_id!` and `Anchor.toml`, and rebuild with `devnet`. The local VM test reads the public program identifier from source automatically. Rerun native rules and all VM tests after synchronization. The new public program ID must be committed/reviewed; the signer file must never be committed. A keypair generated automatically under `target/deploy` is not evidence that the currently compiled `declare_id!` matches it.

## 3. Deploy explicitly to devnet

Run from the controlled deployment environment only after `testSolReady` is true and all keys/identifiers match. Use the exact binary byte length from preflight as `--max-len`. Supply an explicit buffer signer so the CLI doesn't generate/reveal a recovery mnemonic on a failed deploy.

```sh
solana program deploy \
  --url https://api.devnet.solana.com \
  --keypair <secure-test-authority-file> \
  --fee-payer <secure-test-authority-file> \
  --upgrade-authority <secure-test-authority-file> \
  --program-id <secure-test-program-file> \
  --buffer <secure-test-buffer-file> \
  --max-len <exact-binary-byte-length> \
  --commitment finalized \
  --use-rpc \
  --output json \
  contracts/research-escrow/target/deploy/thesis_research_escrow.so
```

Placeholders above are deliberately not runnable until secure signer files exist and the public identifier is synchronized. Check the network genesis before invoking this write command, not just the URL's hostname. Do not skip preflight or feature verification. Preserve signing/deployment credentials securely and prevent CLI diagnostics from exposing secrets. A partial failure can leave a funded buffer; resume using that same explicit buffer rather than recreating accounts blindly.

**Do not use `--final` before initializing config.** The program's `initialize_config` requires the actual loader-v3 upgrade authority. Removing that authority first prevents bootstrap. Review the authority/governance plan before any later handoff or immutable deployment; those actions are not part of this runbook's automated steps.

## 4. Verify and bootstrap

After finalization:

```sh
node contracts/research-escrow/tests/devnet-proof.mjs verify \
  --program <actual-public-program-id> \
  --authority <public-test-upgrade-authority>
```

Verification checks executable loader-v3 ownership, canonical ProgramData PDA, expected upgrade authority and exact deployed bytes against the local artifact (including zero-only padding). It reads any canonical config and validates its owner, discriminator, PDA bump and approved mint. `configuration: null` means bootstrap is still pending; it must not be treated as a working escrow.

Then submit `initialize_config` through the actual controlled upgrade-authority signer, using the real test reviewer, gateway and treasury public keys and the pinned Circle devnet mint. This bootstrap signing integration is not implemented by the read-only tool. Verify those addresses against the intended identities before and after initialization. Only hashes/public metadata belong in deployment reports; no secrets or signer-file contents.

## 5. Actual devnet acceptance

Obtain only Circle's approved test USDC from [Circle's faucet](https://faucet.circle.com/?chain=SOL) for a separate test host. No alternate token named USDC can substitute for the pinned mint. The deployment authority's SOL balance is separate from the host's USDC reward pool.

After verified deployment/bootstrap, test signed funding, authenticated eligibility plus researcher entry, evidence submission, multiple distinct winners, wrong-recipient and replay rejection, THESIS dispute handling, a 2% paid award and a full unused-slot refund. The current contract uses **14-day review and 7-day appeal windows on devnet too**. Local VM tests can advance a simulated clock; actual devnet cannot. A shortened, explicitly test-only contract variant would require a separate reviewed feature/deployment and must never replace production timing silently.

Record finalized signatures, public program/config/vault addresses, immutable terms hash, fee/slot values, exact actual token-balance changes and binary/source hashes. A preflight, local VM pass or compilation does not count as a devnet settlement. Read-only program verification is not an independent contract security review or backend payment-verification service.

No live app configuration, database migration, user wallet change or mainnet funding flag is required by this preparation phase. Financial tables, finalized-chain reconciliation, Privy/app transaction flows and production signer recovery still need the next implementation stages.

## Manual deployment job (separate from inspection)

`Deploy research escrow to devnet` is a new **manual-only** workflow. It does not run when a PR is opened or merged. Select `main` and enter `DEPLOY_DEVNET_ESCROW` to run it. It builds the explicit `devnet` feature, runs Rust/compiled Solana VM/security tests, then resumes the **existing** upload buffer, checks deployed bytes and initializes the pinned disposable configuration. It will not silently upgrade an existing mismatched program or allocate a replacement buffer. It verifies the canonical devnet genesis and approved USDC mint before any signing. Successful repeat runs verify an already configured program without writing.

Required repository Actions secrets:

| Name | Value |
| --- | --- |
| `THESIS_ESCROW_DEVNET_RPC_URL` | Your complete private Helius devnet RPC URL (already configured for inspection) |
| `THESIS_ESCROW_DEVNET_SIGNERS_JSON` | A JSON object with **exactly** `authority`, `program`, `buffer`; each is its existing disposable test signer's 64-byte Solana CLI keypair array |

Use only the previously generated disposable test identities below. Never put a THESIS user's wallet credentials or production keys in this secret. The private test files remain outside Git; GitHub's connector cannot set/read Actions secrets. An authorized operator must add the test bundle through GitHub's secure Secrets UI or approved secret-management tooling. The workflow is ready only after that configuration; this PR does not claim a deployment happened.

- Authority: `68KmD6RMY5BVehCFxzM9A31V7HQeKu284LWMsx5vteDS`
- Program: `AoMXoorC6VgFDZPCKpDw4BCnPVm4Kj2xqbWy3DYNfBJ1`
- Existing buffer: `8knw8X92mvJwJ4two5vg8r5aVk6BtCgakoepaqWirn3V`
- Reviewer: `Agh2g9CxvFqVnoBkqA9ZgNWRHsUWJmKJkd8JQZfpM3y9`
- Gateway: `8cZeGKCLtf4gcwozRr4Fnku5nyBSBhjUwG78NzjUkr1r`
- Treasury: `2R7orqQFKWQoxj8QdE4oksdA2SxRZazyCjKobjTBYg8X`

Only the three deployment signers are needed for this bootstrap: the reviewer/gateway/treasury public keys are instruction arguments. Their private signers are not uploaded or used by deployment. These are test roles; they do not configure real THESIS production authorities or payouts.

The signer bundle is decoded/validated in memory, written only to a private temporary directory (600 files), and removed on success or error. Neither the bundle nor key arrays are sent to output/summary/artifacts. Child CLI output is drained and suppressed because deployment errors can otherwise include endpoint credentials or mnemonic recovery instructions; only generic failures/public final proof are emitted. The CLI child receives a minimal environment without the GitHub signer secret. Deployment is bounded to ten minutes with explicit buffer reuse and no finalization of upgrade authority. An unconfirmed/failed deployment stops bootstrap. Initialization is simulated, signed once and checked for finalized status before configuration roles are verified again. If confirmation times out, use the public submitted signature/config state before retrying; do not assume failure means the transaction did not land.

The upload consumes only disposable devnet SOL. Rent is recalculated using the **remaining** program/account allocation plus a 0.2 SOL reserve, since the buffer already exists. No mainnet flag, application wallet changes, database migration or actual-USDC bounty settlement is part of this job. All 21-day review/appeal timing and 2% award rules remain unchanged. Keep production live funding disabled pending actual acceptance and security review.

### Preparing the existing disposable signer secret

An operator with access to the original test signer files can run:

```sh
node contracts/research-escrow/tests/prepare-devnet-signers.mjs <private-test-signer-directory> <new-private-file-outside-repository.json>
```

This reads only `test-authority.json`, `program.json` and `buffer.json`, validates their exact pinned test public identities, refuses input/output within the repository and refuses to overwrite an existing output. It writes a 600-permission JSON file without printing any credential content. Add that file's contents as the GitHub Actions secret `THESIS_ESCROW_DEVNET_SIGNERS_JSON` through the Secrets UI or approved tooling. Do not attach it to issues/PRs, paste it in chat, or upload it as an Actions artifact. Retain private test backups until devnet acceptance is complete; these disposable signers must never become production authorities.
