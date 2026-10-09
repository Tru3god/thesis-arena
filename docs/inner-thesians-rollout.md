# Inner Thesians: database and access foundation

This is step 1 only. It does not enable Subscribe buttons, drafting controls, checkout, monthly deductions or a recurring wallet signer. No funds move. Existing public theses remain free and are not rewritten.

## Apply to the actual THESIS project

Use the Lovable Cloud SQL editor for THESIS (`zeppwpskrwjknwoevgsc`), not a different connected Supabase project. Review the migration and make a database backup/checkpoint first.

1. Open `supabase/check_inner_thesians.sql` on GitHub, click **Raw**, copy the entire file and run it. Every result must be **true**. If any result is false, inspect first; do not replace existing tables.
2. Open `supabase/migrations/20261009090014_inner_thesians_access_foundation.sql`, click **Raw**, copy the entire file and run it **once**.
3. Run `supabase/verify_inner_thesians.sql`. Every result must be **true**.
4. Run the database security advisors where available. Compare existing issues with the checkpoint; investigate new issues before activating payments.

Do not insert test memberships or fake payment periods into production. The automated database suite uses a separate temporary PostgreSQL instance.

## Architecture

- `creator_subscription_plans`: immutable monthly native Solana USDC prices, with 10% THESIS fee. A new price is a new plan; existing subscribers retain their agreed plan. Amounts are integer atomic units (six USDC decimals), $0.10–$10,000, divisible by ten for an exact 90/10 split.
- `thesis_commerce.creator_subscriptions`: private membership history, one uncancelled membership per creator/viewer pair; self-subscription forbidden. Pending membership alone grants no access.
- `thesis_commerce.subscription_periods`: private immutable monthly periods. Only the trusted backend may record them, after finalized payment verification in the later checkout stage. Backend references are unique and periods cannot overlap. This foundation does not itself verify blockchain evidence or collect fees.
- `research_access_types`: immutable classification of research versions. Old versions retain Premium purchase behavior without rewriting old data.
- Existing `version_content`, private image bucket and `research_entitlements` are reused.

Access requires an active membership and a period covering the current database time. Expiry removes access even if no background job runs. Cancel removes membership immediately; a cancelled membership cannot be reactivated. A later subscription creates a new membership record.

Free editions are public. Premium editions are available to the creator, active Inner Thesians, and purchasers of that exact version. Super editions are available only to the creator and active Inner Thesians; offers and purchase entitlements are rejected. Cancelling does not remove purchased Premium versions.

The count RPC is public. The list RPC returns only public identity fields and requires active membership in that creator's Inner Thesians. The creator does not get an implicit exception to the subscriber-only list rule. Financial records, wallet details and membership history are not exposed by that list.

## Important publishing boundary

Current `theses.reasoning`, evidence, criteria and analysis images are public. This migration does **not** turn an existing public thesis into protected research. Do not put paid content in those public fields and hide it with frontend CSS. The next publishing stage must atomically create a public teaser and store the full Premium/Super body and images in the existing private edition storage. It must also protect paid updates, share-card content and SSR/API responses.

## Next stages

1. Secure publishing integration and draft access/price controls, preserving legacy public publishing.
2. Profile subscription settings, public Inner Thesians count, member-only list, Subscribe and Unlock thesis interfaces.
3. Explicitly authorized subscription and unlock checkout: finalized atomic 90/10 USDC transfers, replay protection and verified period/entitlement creation.
4. Restricted Privy recurring authorization, idempotent scheduler, cancellation/revocation and renewal reconciliation. An expired/failed renewal grants no access; do not silently increase agreed pricing. Cancellation must prevent new billing attempts, while any already-broadcast transfer requires reconciliation.
5. Live acceptance tests with consenting users before declaring recurring billing complete.

No wallet secrets are required or stored by this foundation. Existing login, wallet creation and tipping remain unchanged.
