# Subscription renewal foundation

This stage adds private renewal agreements and an attempt ledger to the existing subscriptions. It does not enable automatic billing, grant a signer, create a schedule, or change the existing one-month checkout. Existing memberships, paid periods and lifetime purchases remain intact; no existing rows are backfilled.

## Apply in Lovable Cloud

1. Run `supabase/check_subscription_renewal.sql`. All six results must be true. If objects already exist, inspect them instead of applying again.
2. Run `supabase/migrations/20261009230212_subscription_renewal_foundation.sql` once.
3. Run `supabase/verify_subscription_renewal.sql`. All eight results must be true.

No new secrets or Privy settings are needed for this stage. Merge only after reviewing the PR. Applying this SQL does not authorize withdrawals from any wallet.

## Implemented boundaries

- Each agreement belongs to one existing subscription and pins its purchased plan, USDC amount and 90/10 split. Creator price changes cannot silently alter those terms.
- Only non-sensitive provider identifiers have columns; no private keys, authorization keys, tokens or wallet credentials belong in these records.
- Agreements start disabled. There is deliberately no authorized state or activation endpoint yet. Neither clients nor service-role API calls can insert/update financial records directly.
- Unique agreement/period and signature constraints reserve the ledger shape for duplicate prevention. Attempt insertion is deliberately blocked until verified execution is implemented. These constraints alone are not proof that a blockchain charge happened once.
- Existing cancellation locks the subscription and triggers renewal stopping atomically. With no signer, the agreement becomes revoked. Future provider-linked agreements will need confirmed provider revocation; the revocation queue is not a running worker in this stage.
- Only reserved attempts are cancelled. Submitted and uncertain payments retain their state and immutable signature for later reconciliation; cancellation cannot undo an already broadcast transfer.
- Caller-scoped renewal status reveals only `enabled: false` and disabled/revocation status. It never exposes other subscribers or provider metadata.
- Paid access still depends on the existing verified paid periods, not renewal records. Cancellation still removes subscriber access immediately and retains purchased Premium access.

## Remaining stages

1. Verify current Privy additional-signer APIs against the installed SDK and provision a dedicated server authorization key outside the database. Add explicit user consent and provider-verified, immutable signer policy terms.
2. Restrict the signer to native Solana USDC, agreed recipient token accounts and amounts, bounded fees and permitted instructions. Deny arbitrary signing, export and wallet updates. Privy's documented stateful policy aggregation currently supports Ethereum methods and rolling windows up to 72 hours; it does not independently enforce a Solana calendar-month spending budget. Do not describe provider limits as doing so.
3. Add a backend-only renewal claim/settlement workflow with database locking, one attempt per period, durable pre-broadcast submission identity, recovery after timeouts and finalized on-chain verification. Resolve uncertain submissions before considering another charge.
4. Add a secret-protected scheduler and provider revocation worker. Recheck consent/cancellation before signing, prevent expired/changed authorization from charging, and reconcile payments already in flight without reactivating cancelled access. A broadcast transaction cannot be retroactively stopped.
5. Test insufficient funds, revoked signers, creator price changes, concurrent workers, cancellation races and network timeouts before enabling any recurring billing. Live wallet consent and financial testing require user action.

Official references: https://docs.privy.io/wallets/using-wallets/signers/add-signers, https://docs.privy.io/wallets/using-wallets/signers/remove-signers, https://docs.privy.io/controls/policies/example-policies/solana, https://docs.privy.io/controls/policies/stateful-policies.
