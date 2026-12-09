# Automatic publication fingerprints and mainnet anchoring

## Behaviour

Every new non-demo publication freezes its original snapshot and SHA-256 fingerprint
atomically in the publication transaction. This works without a wallet. Every
thesis type then requests one author-approved Solana mainnet Memo transaction in the
publishing flow if the linked wallet is ready. Privy's approval UI is explicitly
enabled, cancellable and states the network and estimated real SOL fee. No token
transfer, sponsorship, background signing or automatic resend is performed.

Declining, insufficient funds, a provider failure or delayed finalization leaves
the thesis published. Its page shows **Anchor pending** until a successful finalized
transaction is checked and its receipt saved. The recovery state is saved before
opening Privy, scoped to user, thesis and network. A repeated publication attempt
does not resubmit a stored attempt. If browser storage cannot be written, automatic
submission stops before approval. Browser storage remains a recovery aid; inspect
wallet activity if it was cleared or the browser closed during submission.

Premium/Super publications also receive a private fingerprint, including their full
protected body and attachment paths. Only the fingerprint and receipt metadata are
public; the memo contains the thesis UUID and hash, never the protected body.
Full snapshots require an authenticated, non-cacheable request using the existing
`can_read_version` policy: the author, a buyer of that exact Premium version, or a
current eligible subscriber. Premium purchases do not unlock Super research.
Cancellation or expiry removes subscription-only snapshot access on the next request.
The UI clears private proof state on account change/sign-out. Previously authorised
readers can retain a downloaded snapshot, just as they can retain purchased research.

Anonymous and locked viewers can verify the on-chain commitment against the public
fingerprint, which does not claim to verify unseen private text. Authorised readers
can download and hash the full original and use an authenticated verification action
that rechecks access. Never publish protected snapshots through the public receipt RPC.
Attachment URLs/paths are hashed, not the external bytes they reference.

Existing devnet proofs keep their original immutable records, network labels,
explorer links and recovery keys. They are never relabelled or copied to mainnet.
Historical unanchored theses can be fingerprinted and anchored manually; the new
preparation time and actual block time must not be backdated to publication.

## Rollout

1. Merge the reviewed code and apply
   `supabase/migrations/20261206231924_publication_proofs_mainnet.sql` once to the
   independent production project `srjausujcfoyoxypgbaj`, after the existing devnet
   migration. The migration adds a separate proof table and publication trigger;
   it does not backfill theses, alter settlement, edit outcomes or replace devnet receipts.
   Inspect the SQL Editor migration tracking before using automated CLI deployment.
2. Confirm the server-only `WALLET_SOLANA_RPC_URL` uses a dedicated **mainnet** HTTPS
   provider. Keep `WALLET_SOLANA_DEVNET_RPC_URL` for old devnet receipt verification.
   No endpoint credential may be placed in a `VITE_` setting. Mainnet genesis is
   checked before estimation and verification; an incorrect network is rejected.
3. Deploy the frontend/worker. For automatic hashing to be guaranteed, the database
   migration must be installed before accepting publications through the new UI.
4. With an authored thesis and a funded mainnet wallet, publish and approve
   the displayed fee yourself. Check the finalized mainnet Memo, signer and digest,
   reload the thesis and use **Verify original thesis**. Also test declining approval
   and recovery without publishing a duplicate or signing twice. For Premium/Super,
   verify the public receipt exposes no snapshot contents, and test author, buyer,
   subscriber, cancelled subscriber and signed-out access separately.

Local database/RPC/wallet tests exercise these paths, including legacy preservation
and private-content access. They do not establish a successful live mainnet transaction.
This rollout requires no change to market-data providers or draft PR #94.

The chain establishes a commitment to those exact bytes at transaction time, not
the truth of the research, outcome accuracy or an earlier publication timestamp.
