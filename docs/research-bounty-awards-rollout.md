# Devnet host review and award proposals

This stage adds host-only review, paginated access to confirmed research, available reward-slot selection, explicit host-wallet signing, and proposal confirmation/recovery. It does not fund escrows, pay rewards, refund funds, resolve disputes, or add independent reviewer controls. The existing 2% fee and 14-day review / 7-day appeal rules remain unchanged.

## Apply after merging

1. In the existing THESIS Lovable Cloud database (`zeppwpskrwjknwoevgsc`), run `supabase/migrations/20261016154445_research_bounty_award_proposals.sql` once. The previously applied funding and submission migrations are prerequisites. No existing records are rewritten or deleted.
2. Run `supabase/verify_research_bounty_awards.sql`. Every result should be true, including `all_transaction_gates_disabled`.
3. Deploy the application. Leave funding, submission signing and award signing disabled initially. Hosts can review their confirmed submissions without enabling award transactions.

The separately connected Supabase project is not the THESIS Lovable Cloud database. This implementation does not apply the live migration automatically.

## Controlled devnet trial only

After an app-owned bounty has verified funding and confirmed submissions, enable **only** award signing when ready to test:

- Server: `THESIS_BOUNTY_DEVNET_AWARDS_ENABLED=true`
- Server: `THESIS_BOUNTY_DEVNET_RPC_URL` set to the existing private devnet RPC endpoint.
- Database:

```sql
UPDATE thesis_bounties.deployment
SET awards_enabled = true
WHERE singleton AND network = 'solana-devnet' AND enabled = false;
```

Keep the funding gate `enabled=false` and `THESIS_BOUNTY_DEVNET_BACKEND_ENABLED` false/unset. Award proposals do not require enabling submission signing or configuring a gateway key. The host signs using their existing verified embedded wallet; their private key never reaches THESIS. To pause proposals, set the server award flag false and `awards_enabled=false`. Existing proposal history and research privacy stay intact.

The separate disposable acceptance bounty is not inserted into app accounts by this migration. Its proposal test already succeeded; its original review and appeal schedule remains independent and unchanged.

## Host workflow

Research Hub → Browse → View bounty → Host review.

The host can page through confirmed research, inspect its content/source, and choose a reward slot. The number and gross sizes of slots come from the immutable funded escrow. The UI displays researcher net rewards using integer micro-USDC and the unchanged 2% fee; proposing a winner does not earn a fee or credit a balance.

During the original review window, **Review award proposal** prepares an immutable selection. The server checks the original host wallet, fresh finalized escrow/program evidence, current entry hash, eligible researcher, slot availability, duplicate winners, dispute state and review lock. It accepts only a submission ID and slot number from the client, never a client-supplied researcher, amount, program or content hash. Before the deadline, after review closes, or while review is disputed/locked, signing is unavailable. The contract rechecks its own rules when executed.

The host sees the exact selected researcher, research hash, research content, slot, net reward and RPC-derived test-SOL fee estimate. A required acknowledgement enables **Sign award proposal**. Privy's existing official signing flow signs on Solana devnet. It authorizes one `propose_award` instruction; no SPL-token transfer, payout or refund is included.

One researcher cannot hold multiple reward slots. Existing proposed winners can be replaced by a new explicit signed proposal during review; paid/refunded slots cannot be changed. There is no host “clear winner” control because that is not an operation the existing contract grants the host.

## Recovery and data boundaries

A single pending proposal per bounty serializes host decisions. Its selected research version, slot, recipient, content hash and gross amount cannot change. The signed wire and public signature are durably recorded before broadcast. Retry reuses those same bytes; a finalized receipt is recovered before any replay. Pending proposals poll while the host view is open, with manual check/retry controls too.

A successful finalized exact transaction and matching entry hash are required for confirmation. Confirmation records proposal history; it never marks a reward paid. The current slot allocation is read from fresh finalized escrow state when award verification is enabled. When disabled, the UI labels stored allocations as last recorded. Later replacement proposals do not erase earlier finalized history.

A failed finalized transaction, or an absent transaction whose blockhash is invalid, may expire the pending attempt. Confirmed history cannot expire or be edited. An interrupted preparation with no unsigned wire may be released through status recovery. The backend never silently substitutes another winner or constructs a replacement transaction during retry.

Proposal records are readable only by the authenticated host. Private research remains readable only by its author, host, or an explicitly authorized reviewer under the existing submission RLS. Client writes and direct service-role writes are revoked; controlled backend commands validate active sessions again. No private research content is placed in proposal instruction data.

## Verification

Tests cover host/session isolation, private access, immutable selection, reward-slot count, duplicate winners, one pending proposal, durable staging, idempotent receipts and unchanged escrow principal. Signing tests use real Ed25519 test keys and reject unsigned or altered messages. The production build guard checks that award authorization and database commands stay out of browser bundles.

CI/local tests are not a live app acceptance claim. After configuration, exercise a separate host and researcher account, late/early selection, wrong wallet, duplicate winner, changed research version, interrupted broadcast, replacement proposal and finalized history. Keep real-money funding disabled. Actual payout/refund acceptance remains pending until the existing contract windows allow settlement.
