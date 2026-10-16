# App-linked devnet bounty funding

This stage connects the existing immutable funding backend to **Research Hub → My requests**. It uses the host's existing Privy Solana wallet to sign one devnet `fund_bounty` instruction. It does not enable mainnet funding, settlement, refunds or independent review. Tips/subscriptions and the normal mainnet wallet send flow are unchanged.

## 1. Apply after merge

In the existing THESIS Lovable Cloud database (`zeppwpskrwjknwoevgsc`):

1. Run `supabase/migrations/20261016161230_research_bounty_funding_transactions.sql` once. The previously applied funding, submission and award migrations remain in place.
2. Run `supabase/verify_research_bounty_funding_transactions.sql` separately. Every boolean must be true, including `all_transaction_gates_disabled`.
3. Let Lovable sync/build the merged app. In **Research Hub → My requests**, an unfunded bounty shows its draft controls and “Devnet funding is not enabled yet.” Linked terms cannot be edited or deleted. Commissions remain private drafts without a funding action.

This migration adds an owner-only transaction outbox and controlled backend commands. It does not enable a gate, alter existing records, insert a test bounty, copy the separate acceptance bounty into app accounts, or move funds. The Supabase connector's other project is not the THESIS database.

## 2. Controlled funding trial

Only after the migration and build are ready:

- Keep real-money funding disabled.
- In Lovable Cloud server secrets/configuration, set `THESIS_BOUNTY_DEVNET_BACKEND_ENABLED=true`.
- Keep the existing server-only `THESIS_BOUNTY_DEVNET_RPC_URL` set to the private **Solana devnet** RPC endpoint. Never put it in a `VITE_` variable or browser code. A dedicated endpoint is preferable: the shared public endpoint may reject or rate-limit cloud traffic. If `THESIS_ESCROW_DEVNET_RPC_URL` is already configured server-side, the application may use it as a fallback for failed reads. Every provider must pass its own Solana devnet genesis check; a mainnet endpoint cannot be used. Broadcasts are never automatically replayed against another provider.
- Enable only the devnet funding gate in the THESIS SQL editor:

```sql
UPDATE thesis_bounties.deployment
SET enabled = true
WHERE singleton AND network = 'solana-devnet';
```

Leave `submissions_enabled=false`, `awards_enabled=false` and their server flags off until their separate test steps. No gateway key is required for funding; only the host signs. No user private key is provided to the backend.

Using a THESIS host account with its existing embedded Solana wallet:

1. Copy the Solana wallet address. Obtain **test SOL and devnet test USDC**, not real assets. The accepted mint is `4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU`. Mainnet USDC does not fund this trial. The current wallet dashboard's normal mainnet balances are not devnet balance evidence; the funding preflight checks devnet balances directly.
2. Create a new bounty draft with a small budget (for example, 2 test USDC, two equal reward slots), clear deliverables/judging criteria, and a deadline far enough in the future to complete researcher submission testing. Save it.
3. Select **Review devnet funding**. This freezes the exact draft revision, visibility, reward slots and original deadline. It does not sign or broadcast yet. It is not possible to edit/delete that linked draft, even if signing is canceled; use a new draft for different terms.
4. Review the locked brief, full budget, per-slot rewards after the 2% paid-award fee, original deadline, review/settlement dates, RPC-estimated network fee and escrow/vault account rent.
5. Select the acknowledgement, then **Sign and fund test bounty**. Privy's official signing flow uses `solana:devnet`; the backend verifies the exact message and host Ed25519 signature before saving and broadcasting it.
6. Wait for finalized confirmation or select **Check funding status**. Only a verified finalized deposit opens the bounty in **Browse**. A wallet signature or “submitted” state alone is not proof of funding.

The deposit must match the existing pinned program bytes, original accounts/mint, immutable brief hash and exact budget token deltas. Program/config/mint and devnet genesis are checked before signing as well as during receipt verification. The original review is 14 days, followed by a 7-day appeal window; these are not shortened for the UI trial.

## 3. Recovery

- A single pending funding attempt per request is allowed. The exact signed transaction and signature are durably saved before broadcast; retry uses those same bytes, never a new deposit.
- **Check funding status** remains available when the server funding flag is paused. It reloads the current status/configuration first; it does not sign, broadcast, change a gate, or release an attempt while funding is off. Incomplete status responses fail closed with a retry action rather than treating the draft as unfunded/editable.
- Expired prepared transactions display a message and cannot be signed. Use **Check funding status** for the chain checks before preparing again.
- If the browser closes after signing/broadcast, return to **My requests → Check funding status**. Submitted attempts also poll while the panel is open.
- For uncertain broadcasts, use **Retry same funding transaction**. Never fund a duplicate bounty to repair an unconfirmed receipt.
- An unsigned interrupted preparation can be released through **Check funding status**. A prepared/signed transaction can be released only after finalized failure or chain-proven blockhash expiry and verified escrow absence. Wall-clock expiry alone does not prove a submitted transaction failed.
- If an escrow already exists but its receipt is not verified, the app blocks another deposit. Recover the original funding signature with support/the existing confirmation backend; do not delete database rows or alter the frozen terms.
- An expired attempt does not unlock/change its original brief. A new attempt uses the same immutable escrow/terms.

After a verified deposit, disable funding again (after confirmation/recovery completes):

```sql
UPDATE thesis_bounties.deployment SET enabled=false WHERE singleton;
```

Set `THESIS_BOUNTY_DEVNET_BACKEND_ENABLED=false` too. Existing funded browse records remain visible. Enable submissions using `docs/research-bounty-submissions-rollout.md` for a separate researcher account, then awards using `docs/research-bounty-awards-rollout.md` during that bounty's original review window. The existing dedicated devnet gateway key is needed only when a researcher joins; it is not the host's or researcher's private key.

## 4. Verification boundary

Automated checks cover RLS/session/host isolation, immutable terms/wires, one pending attempt, stage-before-broadcast, exact signed-message verification, real Ed25519 signatures, pinned program preflight, wrong network/token/insufficient funds, chain-based expiration, receipt recovery and unchanged principal. Browser production bundles must not include backend commands or secrets.

Live app/Privy/devnet funding and researcher-submission acceptance are still rollout tests. CI passing does not mean a program was deployed, the database was migrated, a bounty was funded or a payout was made. No live migration, blockchain transaction, deployment or transaction-gate change is performed by this PR.
