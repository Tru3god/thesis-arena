# THESIS commerce fees — preparation, 14 December 2026

## Approved business scope

New commerce payments should use **1% of gross USDC, capped at 0.10 USDC**:

- Thesis and profile tips: one cap per tip.
- Premium thesis and research edition purchases: one cap per completed purchase.
- Creator subscriptions: one cap per successfully paid subscription period,
  including renewals once the payer's permissions match the new policy.
- Research bounties and commissions: one cap across the original funded request,
  shared proportionally across its reward slots; earned only on paid awards.

The platform share is deducted from the gross amount, not added to it. Solana
network fees and account rent are separate. Ordinary wallet transfers to external
addresses, incoming deposits and transfers between wallets have no THESIS fee.
This scope was explicitly confirmed by the owner. No non-USDC asset conversion or
new wallet-transfer fee is implied.

Policy identifier: `usdc-1pct-cap-0.10-v1`. Shared exact arithmetic is prepared in
`src/lib/payment-fees.ts`; four executable tests cover boundary and malformed
amounts, maximum supported values, 1–50 winners, conservation and partial refunds.
The module is connected to new tip and direct-checkout preparation on this branch. Saved renewal permissions select their explicit policy; new legacy charges are paused, while already-submitted transactions remain reconcilable. No production rollout has occurred.
The prepared mainnet escrow Rust rules implement the same bounty calculation.

## Payment screen preview

Every new payment review should display the exact recipient amount, exact THESIS
fee, and the label **1% · max 0.10 USDC** instead of a fixed 90/10 split. For
example: 0.10 tip -> publisher 0.099 / THESIS 0.001; 5 purchase -> creator 4.95 /
THESIS 0.05; 25 subscription -> creator 24.90 / THESIS 0.10.

Bounty previews should show the aggregate estimated fee and net slot rewards,
with the shared cap and the no-fee treatment of unused slots. A 100 USDC bounty
with two equal slots reserves 0.05 fee per slot, so one paid slot and one refund
collects only 0.05. Display historical receipts using their recorded amounts and
policy rather than relabelling them with the current fee.

The owner approved the visual preview on 14 December. The branch implements those labels and exact-amount reviews, with explicit legacy devnet and historical-quote disclosures. This approval does not deploy the branch.

## Integration inventory and release gates

| Payment path              | Existing enforcement that must change together                                                                                                                                              |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Thesis/profile tips       | `tips/input.ts`, `tips/chain.server.ts`, saved quote rows, `thesis_tips` split constraints, tip/profile/dashboard UI                                                                        |
| Premium/edition purchases | `checkout/service.server.ts`, quote validation and `prepare_direct_research_payment`, `research_payments` constraints, checkout/edition UI                                                  |
| Initial subscription      | Checkout path above, creator plan policy, subscription receipts and consent text                                                                                                            |
| Renewal                   | `renewals/policy.server.ts` exact recipient permissions, `renewals/chain.server.ts` transfer amounts, agreements/attempts/settlement SQL, explicit payer re-consent for changed permissions |
| Legacy escrow commerce    | `escrow-accounting.ts`, versioned offer/purchase-intent terms, receipt/journal verification and SQL constraints                                                                             |
| Bounties/commissions      | Mainnet program, separate application adapter, terms hash and funding snapshots, award receipt checks, reward preview/UI; existing devnet receipts retain 2%                                |
| Wallet transfers/deposits | No THESIS fee change                                                                                                                                                                        |

Do not merely change the transfer builder: current SQL requires 90/10 amounts in
several paths and would reject new receipts. Do not relax this to accept arbitrary
splits. Introduce an explicit immutable fee-policy version and validate the exact
formula for that version in both server and database.

Existing quoted transactions remain tied to their saved message digest and
recipient amounts, including retry/reconciliation after a rollout. Confirmed
receipts and journals must never be recalculated. Existing renewal policies
permit exact old recipient amounts: pause new scheduling for agreements awaiting
new payer consent; never silently expand signer permissions or invalidate an
in-flight submitted transaction. Old offers and agreements need an explicit,
reviewed transition rather than rewriting immutable terms.

The additive migration, new-quote builders, saved policy selection, exact renewal provider restrictions and matching UI are implemented on this branch. Database regression checks exercise both fee versions and immutable receipts. New legacy renewal claims are excluded in SQL and in the worker; pending legacy transactions retain reconciliation. Existing renewal agreements are not rewritten: revoke the old permission and start a new subscription to grant capped-fee consent. This retains payment history but does not provide an in-place agreement upgrade.

Before production: finish all CI, review and apply the additive migration to the independent backend before deploying the app, verify RLS/grants and schema state, and run owner-confirmed controlled live payments. No automatic renewal enablement is included. Research escrow still needs its separate mainnet adapter, deployment and live verification; funded devnet awards retain their original 2% terms. The previously verified 90/10 mainnet tip remains valid historical
evidence of its original terms.

This is a preparation branch. No production migrations, configuration switches,
mainnet deployment, payment or renewal signing is performed. Hackathon submission
and mainnet activation remain separate decisions.

## Implementation validation

The approved preview has been implemented in the existing payment layouts. New
quotes carry an explicit immutable policy; saved legacy quotes can settle at
their original split. The database test includes a quote prepared before the
migration and reconciled after it. The migration updates no existing payment
amounts or granted provider permissions. An unconsented legacy agreement can
adopt the new fee exactly once when first consent is reserved; previously
consented agreements cannot change policy. Old renewal claims/arming are blocked,
while submitted/uncertain attempts remain reconciliable.

The development bootstrap includes 40 migrations. Its original baseline source
commit remains historical provenance; the new fee migration is independently
bound by its manifest SHA-256. The dated 39-migration owner rehearsal is unchanged.

The migration pauses the database renewal worker switch and requires the new
versioned consent RPC. An old app cannot provision a legacy provider split for a
new capped agreement during rollout. Verify and explicitly re-enable billing
only after the new app and exact provider policies are checked. Already-broadcast
payments retain reconciliation even while new billing is paused.
