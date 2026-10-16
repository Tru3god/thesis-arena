# Devnet bounty research submissions

This increment adds public funded-bounty browsing and details, account submission history, immutable research versions, explicit wallet signing, and confirmed research delivery. It reuses the existing THESIS authentication, Privy wallet, Research Hub drafts and verified bounty funding records. It does not fund a bounty, move USDC, choose winners or pay rewards.

## Apply safely after merging

1. Open the existing THESIS **Lovable Cloud** SQL editor (project `zeppwpskrwjknwoevgsc`). The separately connected Supabase project is not this database.
2. Run `supabase/migrations/20261016005911_research_bounty_submissions.sql` once, after PR #77's funding migration.
3. Run `supabase/verify_research_bounty_submissions.sql`. Every boolean should be true, including `funding_and_submissions_disabled`.
4. Deploy the application. Browse will show only actual verified funded records. If no app bounty has been funded, the list is empty. The separate disposable acceptance bounty is not silently inserted into an app account.
5. Keep both funding and submission gates disabled while the existing staged devnet acceptance test continues. No mainnet functionality is enabled by this migration.

## Later: explicitly enable submission testing on devnet

Do this only once an app-owned bounty has been funded and verified through the reviewed devnet funding flow. The host and researchers must have separate authenticated THESIS accounts and their existing verified embedded Solana wallets.

Server configuration:

- `THESIS_BOUNTY_DEVNET_SUBMISSIONS_ENABLED=true`
- `THESIS_BOUNTY_DEVNET_RPC_URL`: the devnet RPC endpoint, held only on the server. Never put a Helius secret URL in a `VITE_` variable.
- `THESIS_BOUNTY_DEVNET_GATEWAY_KEYPAIR`: JSON array of the **dedicated devnet gateway** keypair, matching the gateway public address already pinned in the deployed contract/config. This is a service test identity, not a THESIS user's private key. Do not use a user wallet, host wallet, mainnet key or a newly generated mismatched gateway. Never paste it into chat, source code or SQL. Use the existing private test signer backup if available; GitHub does not reveal saved secret values.

Then, in the correct database, enable **only** the submission gate:

```sql
UPDATE thesis_bounties.deployment
SET submissions_enabled = true
WHERE singleton AND network = 'solana-devnet' AND enabled = false;
```

Leave `THESIS_BOUNTY_DEVNET_BACKEND_ENABLED` false/unset and the deployment's `enabled` funding flag false. Enabling submissions does not enable preparation of new deposits. To pause submission signing/ingestion, set the server submission flag false and `submissions_enabled=false`. Existing confirmed content remains readable under its privacy rules.

## User flow

Research Hub → Browse → View bounty displays the frozen brief, criteria, slot rewards, deadline, host and result visibility. Anonymous visitors can browse; submitting requires THESIS login and the existing embedded wallet. The host and platform role wallets cannot enter their own bounty.

A researcher writes a title, analysis and optional HTTPS supporting source, then selects **Review submission**. The server verifies current finalized escrow evidence and creates an immutable content version. The researcher then acknowledges the original terms and explicitly selects **Sign and submit research**. Privy's official `useSignTransaction` signs on **Solana devnet**. Normal wallet sends remain on their existing selected mainnet networks.

For a new entry, the transaction atomically joins the bounty and records the research hash. THESIS co-signs only after verifying the researcher's signature over the exact server-prepared message. Existing entries submit a new hash with their researcher signature. The researcher pays devnet SOL network fees and, for a new entry, entry-account rent; these estimates come from RPC. No USDC is charged for submitting.

The private gateway key is imported in server memory only through the official Solana SDK and never persisted or sent to the browser. THESIS never receives an end user's private key. Only the immutable research hash—not its body or source URL—is included in the program instruction.

## Recovery and permissions

The signed wire transaction and its public signature are stored before broadcast, in a controlled backend-only command. A retry reuses the exact signed transaction. Interrupted broadcasts recover the original signature; they never create a second join or a replacement transfer. Pending submissions poll for finality while their details are open, and users can check status or retry the same transaction manually.

A finalized successful transaction and matching on-chain Entry content hash are required before the database marks a submission confirmed. Expired/failed transactions release the single pending-version restriction only after the backend checks chain status/blockhash validity. A confirmed version is immutable and cannot be expired. Updating research creates a new version; a pending version must be resolved first.

Unconfirmed/expired research is visible only to its author. Confirmed public research is readable publicly. Confirmed private research is limited to its author, the bounty host and explicitly authorized reviewers. Reviewers are assigned by a database administrator to the private `thesis_bounties.reviewers` table for a specific request; usernames, follows, subscriptions and client-editable profile fields grant no reviewer rights. No reviewer is assigned automatically.

No winner-selection or payout control is added. Hosts can read confirmed submissions under RLS; the existing contract's intended winner count, 2% awarded-only fee, review window and appeal window remain unchanged.

## Verification and limits

CI runs database preservation/RLS tests; immutable version and transaction staging tests; real Ed25519 researcher/gateway signature tests; entry layout validation; exact-message and content-hash receipt checks; and UI tests for anonymous browsing, private visibility messaging and acknowledgement before signing. The production build check rejects gateway signing code/secrets in browser bundles.

These tests do not claim that a live app submission has succeeded. Once enabled for a controlled devnet trial, verify separate-account submission, rejected host entry, insufficient test SOL, cancellation, deadline expiry, interrupted-broadcast recovery and public/private/reviewer access. Do not transact real funds for this test. The original manual acceptance bounty and contract schedule remain separate.

Research bodies are plain text (up to 20,000 characters), with an optional HTTPS source URL; this phase does not add file attachments. List endpoints return the latest 100 visible submissions; extended pagination and winner selection are subsequent work. Confirming an older transaction after its Entry was independently overwritten outside THESIS fails closed and needs reconciliation, rather than falsely attesting that older research as the current entry.
