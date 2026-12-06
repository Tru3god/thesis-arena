# Proof of Thesis — devnet v1

For the automatic publication fingerprint and mainnet path, see
[publication-proofs-mainnet.md](publication-proofs-mainnet.md). This document
records the legacy devnet protocol and its verified live checkpoint.

An optional author-approved Solana devnet Memo commits to the original content of
one public, Free, non-demo thesis. This first release is a **devnet demonstration**,
not a mainnet notarization service. Devnet history can be reset. It does not change
outcomes, accuracy, price verification, publication rules or the settlement worker.

## What is committed

Preparation saves one immutable snapshot from the existing published database row.
It includes the thesis UUID, author UUID, original publication time, asset and ticker,
network/contract or CoinGecko ID, headline, reasoning, direction, conviction, horizon,
verbatim and numeric target, deadline, invalidation, evidence URLs, image paths,
market baseline and settlement rule. It excludes later updates, comments, votes,
profile names, outcome and reputation calculations. Evidence URLs and image paths
are references; external web pages and file contents are not hashed.

The snapshot format is versioned `thesis-proof-v1`: PostgreSQL `jsonb::text`, saved
verbatim as `snapshot_text`. UTC timestamps use six fractional digits and `Z`;
numeric target is a string, missing values remain null, and array order is retained.
The commitment is SHA-256 of the exact UTF-8 snapshot bytes. Do not reserialize JSON,
normalize Unicode, alter whitespace or append a newline before checking the hash.
Both the database and application recompute the digest. Public reads also compare the current original publication fields with the preserved snapshot; a mismatch blocks verification. The original snapshot can
be viewed and downloaded from the thesis page.

Memo format:

```text
THESIS proof v1:<thesis-uuid>:<64-lowercase-hex-sha256>
```

The version-0 transaction contains exactly one Memo instruction, with the author's
linked embedded Solana wallet as fee payer and sole signer. It explicitly targets
devnet, requires the author's approval, uses simulation, and disables sponsorship
and optimistic broadcast. It has a network fee in devnet test SOL and no transfer.
No automatic signing, airdrops or automatic resends are performed.

## Lifecycle and verification

1. On a published Free thesis, its author opens Proof of Thesis and prepares it.
   A restricted authenticated RPC validates the original author and active linked
   wallet and freezes the snapshot. Repeated preparation returns the same snapshot.
2. Review the exact snapshot, memo and estimated test fee, check the approval box,
   and approve the transaction in Privy. A quote expires after 60 seconds.
3. The returned signature is saved locally per user and thesis. Confirmation checks
   devnet genesis, finalization, successful execution, signature, sole signer/fee
   payer, exact memo, absence of extra/inner instructions, slot and block time.
4. Only the server's service-role RPC can record the verified receipt. That receipt
   is immutable and idempotent for the same signature, slot and time. It does not
   update the thesis or its outcome. Anchor time is shown separately from publication
   time; a later anchor cannot establish that the original text was on-chain earlier.
5. Anyone can download the original snapshot, compare its hash with the Memo in the
   explorer, and use **Verify original thesis** for a fresh RPC check. This checks
   the cryptographic commitment and wallet signature, not the truth of the argument
   or a price outcome. THESIS's account-to-wallet association remains an application
   identity assertion; the chain itself identifies a signing wallet, not a person.

A finalized check needs a readable successful transaction and block time. Missing,
reset, unavailable or non-finalized history is not reported as a fresh verification.
An existing saved receipt remains visible when devnet cannot currently serve it.

For independent hashing on a downloaded file:

```sh
shasum -a 256 thesis-proof-v1-THESIS_UUID.json
```

Compare the result with the exact Memo and inspect the signer and successful
finalization in Solana Explorer on devnet. Publication time is a committed database
field; the transaction's block time establishes the on-chain commitment time.

## Recover without paying another fee

If confirmation is interrupted, use **Check existing transaction** after reload.
This reads the preserved snapshot without a new fee estimate, signature or broadcast.
If Privy submission returned no signature, the UI preserves an uncertain state
before opening Privy. Inspect devnet wallet activity for the exact memo and recover
its signature with **Recover a submitted proof**. A failed RPC or browser storage
failure is not proof that no transaction was sent. Starting another preparation is
an explicit action after inspecting activity. The database never replaces a
finalized proof with another receipt.

## Rollout

1. Review and apply `supabase/migrations/20261206223000_devnet_thesis_anchors.sql`
   to independent project `srjausujcfoyoxypgbaj` using the normal migration process.
   It creates only the anchor table, immutable guard and restricted RPCs; it does
   not backfill or change existing publications, wallets, jobs or outcomes.
2. Deploy the web code. A missing read RPC hides the new panel so existing thesis
   pages continue to work before the migration is installed.
3. Retain the configured server-only `WALLET_SOLANA_DEVNET_RPC_URL` Secret from the
   successful live wallet check. See `solana-wallet-check.md`. Keep mainnet settings
   and draft PR #94 unchanged.
4. With a real authored Free thesis, test prepare, approval, rejection, finalization,
   reload/recovery and anonymous verification. Retain the real devnet transaction
   link. Do not backdate a fixture or fabricate an outcome for a demo.

Automated checks use local PostgreSQL fixtures and controlled RPC/Privy responses.
They do not prove the feature has been deployed or that an actual thesis has been
anchored. Mainnet support, paid/private content and hashing attachment bytes are
outside this version.

## Live devnet checkpoint — 6 December 2026

The owner applied the migration through the independent project's SQL Editor and
completed an actual thesis anchor followed by **Verify original thesis**. A later
read-only check of Supabase and the public Solana devnet RPC independently matched:

- Thesis: `551955b6-af0d-4b84-acc1-b91bbfdbf241` (TEST THESIS 2, BNB bullish).
- SHA-256: `53c135111d259581f7693612afbe7b7af70ccabf95a505c14d5430012dc9a1f8`.
- Finalized slot: `530256580`.
- Anchor block time: `2026-12-06T22:44:28Z` (23:44:28 Lagos time).
- Saved verification time: `2026-12-06T22:44:34.300342Z`.
- [Finalized devnet transaction](https://explorer.solana.com/tx/3FpKsWw86nizf3N2WAkXmVYEKFEFa24f9kqKSz7vi4g38mwbTbvCPciRYgscyN5ZwsNfNdf1eip9a3DkS2grkw7h?cluster=devnet).

The independent RPC check confirmed devnet genesis, finalized successful execution,
one exact Memo, the expected sole signing wallet and no inner instructions. The
stored snapshot digest and current original-field comparison both matched. Live
permission checks confirmed RLS enabled, no direct anonymous read or authenticated
insert/update access to the table, no anonymous prepare permission, and a service-only
receipt recorder. This validates one real **devnet** execution; it does not establish
mainnet reliability, outcome accuracy or future devnet history availability. This
anchor concerns a BNB prediction; its Solana transaction is the commitment layer,
not evidence of Solana-token market-data discovery.

Existing objects are live: do not rerun the one-time migration on this project.
The SQL Editor execution should not be assumed to have registered a CLI migration
history entry; reconcile migration tracking separately before future automated rollout.
