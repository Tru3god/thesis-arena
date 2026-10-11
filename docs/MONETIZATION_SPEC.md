# THESIS monetization specification

THESIS adds a creator economy and research marketplace to the existing application. Existing free theses, immutable prediction criteria, comments, votes, profiles, bookmarks, sharing and analytics remain intact.

| Decision       | Requirement                                                                                                               |
| -------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Currency       | USDC and additional explicitly approved stablecoins                                                                       |
| Networks       | Solana primary; Base additional                                                                                           |
| Revenue split  | 90% creator / 10% THESIS for purchases, subscriptions, tips and sponsored research                                         |
| Premium access | Lifetime access to the exact purchased edition                                                                            |
| Updates        | Edition history remains visible; creator explicitly chooses to grant later editions to existing buyers                    |
| Payouts        | Manual requests and automatic scheduled withdrawals, with minimum balance, wallet verification and settled-payment checks |
| Rewards        | Stablecoins only; no THESIS token reward pool for launch                                                                  |
| Marketplace    | Global, subject to applicable geographic and payment eligibility restrictions                                             |
| Wallets        | Privy embedded multi-chain wallets; Solana USDC thesis tips are the first gated monetization flow                         |

## Stage 2A: protected editions and access

Public `research_versions` contains edition metadata and public change summaries, linked to the existing thesis and profile. Public summaries must never contain the premium body. The complete edition and at most ten immutable PNG images are stored separately in `thesis_commerce.version_content` and the private `research-premium-images` bucket. Existing public reasoning, updates and images remain public and cannot be made premium retroactively.

Public `research_offers` describes exactly one edition, an approved stablecoin asset, an integer price in atomic units and the fixed 1,000 basis point platform fee. Offers are immutable; a revised price or edition creates a new offer. These records do not enable checkout or certify a payment. The initial approved asset configuration contains native mainnet USDC on Solana and Base, using [Circle's official USDC identifiers](https://developers.circle.com/stablecoins/usdc-contract-addresses). A backend operator can disable an asset, but cannot repurpose its identity. Additional assets require explicit backend approval and payment-provider support in a later stage.

`research_entitlements` contains immutable owner-readable lifetime access records. Anonymous visitors cannot read the table. Creators cannot grant arbitrary people access through the update API; they can explicitly extend an existing buyer's access from an older edition of the same research. There is no expiry, automatic upgrade or revocation endpoint. After Step 2B.1, direct service-role entitlement inserts are revoked in favor of the dedicated atomic escrow settlement function. The `backend` source is a nonfinancial provisioning foundation: it does not itself prove a purchase. No production grants are created in this stage. A later verified-payment implementation must issue grants atomically with the purchase record and store its durable reference here.

All financial verification and grant issuance must run through the backend. Client roles have no direct edition, offer or entitlement writes. Edition and offer creation use authenticated RPCs with ownership checks, server timestamps and request UUIDs for safe retries. Edition creation serializes on the existing thesis to assign edition numbers. Price inputs use decimal strings of positive atomic units; the database caps them at 9,007,199,254,740,991 for exact JSON integer representation. USDC uses six decimals: `1500000` means 1.5 USDC. No floating-point calculation should be used for payment verification or fee allocation.

Public metadata/history reads never reveal edition bodies. Only the edition creator or an entitled buyer can read the private body or its image objects. New edition access is denied by default even to buyers of the previous edition. Lifetime grants and content are protected against UPDATE and DELETE, including ordinary privileged SQL writes. These restrictions deliberately make deletion/account-erasure and exceptional legal remediation a later backend policy decision rather than a casual client action.

## Sequence

1. Audit and code checkpoint (completed; live backup coverage remains to be confirmed).
2. Edition/access foundation (this PR); then verified payments and financial ledger/security in a separate reviewed stage.
3. Creator dashboard.
4. Premium checkout and exact-edition lifetime purchase grants.
5. Tips and subscriptions.
6. Stablecoin wallet/payment verification integration.
7. Bounties and escrow.
8. Withdrawals and scheduled payouts.
9. Security testing and launch.

## Current implementation status

The previous wallet/checkout implementation was removed. The subsequent embedded multi-chain wallet phase adds only Privy wallet infrastructure: existing THESIS authentication, user-controlled EVM/Solana wallets, basic send/receive, balances/history and official key export. The wallet infrastructure did not activate monetization. The new tips phase below adds a separately gated payment flow; purchases stay unavailable regardless of old environment flags. See [wallet rollout](embedded-wallet-rollout.md) for required deployment configuration and live acceptance tests; local code checks alone do not establish a working production wallet.

Applied migrations, private wallet/payment records, entitlement records and their access protections remain preserved. The new embedded-wallet identity metadata is separate from historical commerce payment proofs. Premium publishing and existing authorized access remain available. Do not follow the obsolete payment rollout instructions or enable checkout as part of this phase.

The private Earnings page now shows confirmed tip earnings from database receipts. Purchases, subscriptions and scheduled payouts remain unavailable. Never display fabricated balances or financial activity.

## Solana USDC tips

The first replacement payment flow is direct thesis tips only: one user-approved atomic transaction sends 90% native Solana USDC to the publisher and 10% to the THESIS treasury. A server-created immutable quote binds the existing thesis author, verified embedded wallets, exact integer amounts and unique tip memo. Backend finalized-chain verification creates the successful receipt; browser buttons cannot certify payment. Existing historical commerce records remain intact. Purchases, subscriptions, bounties, escrow payments, rewards and scheduled payouts are not enabled by this phase. See [USDC tips rollout](usdc-tips-rollout.md) for the migration, treasury configuration and required live acceptance tests. Tips remain unavailable until that setup is complete. Confirmed tip earnings are now available on the private Earnings page.

## Inner Thesians and publication access

THESIS users are **THESIANS**. A creator’s active subscribers are **Inner Thesians**. Creators choose a monthly USDC subscription price. The revenue split is 90% creator and 10% THESIS. Cancellation immediately removes membership/access and stops future billing; purchased Premium versions remain accessible for life. Automatic renewal requires explicit restricted wallet authorization and verified backend settlement.

| Publication    | Access                                              | Main action   |
| -------------- | --------------------------------------------------- | ------------- |
| Free Thesis    | Everyone                                            | Read thesis   |
| Premium Thesis | Active Inner Thesians or purchasers of that version | Unlock thesis |
| Super Thesis   | Active Inner Thesians only                          | Subscribe     |

Creators select the publication type and Premium unlock price while drafting. Existing published theses remain free. Subscription counts are public beside followers; the list is available only to active subscribers. Subscribe belongs beside Tip USDC on another creator’s profile.

The first implementation adds immutable subscription plans, private membership/paid-period records, classified private research editions and access RPCs. It does not activate checkout or recurring billing, or yet change the public thesis publishing flow. See [foundation rollout](inner-thesians-rollout.md). Upcoming publishing integration must keep full paid content, criteria, protected updates and images out of public fields and anonymous responses.

## Secure original publishing

New Premium and Super originals publish atomically as public previews plus private original editions. Drafting retains the selected type and Premium USDC price. Protected analysis, target/invalidation, evidence, images and discussion/update bodies are not returned by anonymous feed/detail APIs. Public metadata includes headline, preview, asset, direction, conviction, horizon and publication time. Existing theses stay Free. See [protected publishing rollout](protected-publishing-rollout.md).

Checkout and recurring billing remain disabled. Automatic settlement and original performance/resolution panels currently apply only to Free publications; paid criteria remain private. Existing Free-thesis editions are preserved.

## Direct checkout stage

Premium original unlocks and initial one-month subscriptions now have server-gated native Solana USDC checkout. Each transfer is explicitly approved in Privy and finalized proof grants access atomically with its receipt. No pending/failed transfer grants access. Cancellation removes subscriber access immediately while retaining purchased Premium originals. Initial subscription checkout expressly does not authorize automatic deductions; restricted recurring authorization and scheduled renewal remain a separate required stage. See [direct checkout rollout](direct-research-checkout-rollout.md). Existing escrow records and tip flows remain intact. Purchase/subscription earnings reporting will be added separately.


## Research Hub: staged introduction

Research Hub brings commissions and community bounties into one section. Bounty hosts declare their intended number of winners and reward allocation before funding. Published judging criteria must reward research quality, including evidence that contradicts the requester's premise. Commissions use one selected researcher and agreed deliverables; bounties can award multiple distinct researchers. Completed research may be public or private according to terms agreed before work begins.

The initial increment supports private drafts only. No funded listing, submission, award, payout or refund is active. See [Research Hub rollout](research-hub-rollout.md) for the additive migration and the real escrow prerequisites. A funded label must be backed by finalized deposits into an actual deployed escrow contract, not a database amount, receipt stub, treasury transfer or host's wallet balance. Winner count, allocations, deadline, fee/refund treatment, judging and dispute terms become immutable when funding is accepted.


### Commission and bounty economics (confirmed)

Research Hub commissions and bounties have a separate fee: **98% researcher / 2% THESIS**, earned only on amounts actually awarded. Unused gross reward slots are refundable after review and disputes close, without a platform fee. Hosts judge normally; THESIS adjudicates disputes over frozen unsettled funds. An unresolved dispute blocks both payout and refund. Existing purchases, subscriptions, tips and sponsored research keep their current split. The Solana bounty program implements these rules in source and local tests; it is not deployed or connected to application funding yet.
