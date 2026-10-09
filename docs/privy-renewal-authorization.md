# Monthly subscription consent and restricted Privy permissions

This stage adds explicit consent, per-subscription signer/policy provisioning, official wallet attachment, backend verification and selective revocation. It reuses the existing renewal agreements, paid subscription records, authentication and embedded wallets. **Automatic charging is still disabled.** No worker, schedule, renewal transaction or extra access period is created. Existing one-month checkout and lifetime Premium entitlements continue to work.

## Rollout

1. In the THESIS project's Lovable Cloud SQL editor, run `supabase/check_subscription_renewal_consent.sql`. All six results must be true before first application. If `consent_not_installed` or `consent_rpcs_not_installed` is false, inspect migration history rather than applying again.
2. Apply `supabase/migrations/20261009232326_subscription_renewal_consent.sql` once, then run `supabase/verify_subscription_renewal_consent.sql`. All eleven results must be true. The migration adds nullable consent fields to existing agreements without backfilling or rewriting historical values. It never drops/truncates tables. Do not apply this to a different connected Supabase project: THESIS uses `zeppwpskrwjknwoevgsc`.
3. Merge/deploy this PR and keep `THESIS_RENEWAL_AUTHORIZATION_ENABLED=false` while setting up backend configuration. Run Supabase database advisors on the actual THESIS project; local tests cannot replace those live checks.
4. Set the following **server-only Cloud secrets**, using the existing Privy app credentials and treasury where already configured. Never use `VITE_` for secrets or authorization keys.

| Name | Value |
| --- | --- |
| `PRIVY_APP_ID` | THESIS app ID `cmuvl66pw000f0cjybbwni2zb` |
| `PRIVY_APP_SECRET` | Existing THESIS Privy app secret |
| `PRIVY_BILLING_QUORUM_ID` | `ok67dxqytu2tp1hyo9ehb0oy` |
| `PRIVY_POLICY_OWNER_QUORUM_ID` | `pguo9yt8ztwyvd04v7zzp8zt` |
| `PRIVY_BILLING_AUTHORIZATION_KEY` | Private authorization key belonging to **THESIS Billing**, obtained through Privy's dashboard and placed directly in backend secrets |
| `THESIS_TIPS_SOLANA_TREASURY` | Existing treasury `7Zc3zMPHM2poKCosBLGbKiXTtdpZ1r5dVhyy5iBe16ZL` |
| `THESIS_RENEWAL_AUTHORIZATION_ENABLED` | `false` initially; `true` only for controlled consent testing |

The billing authorization key is an application signer key, **not a user's wallet private key**. It is used only to authorize deletion of an individual subscription's signer quorum in this stage. Do not paste it into chat, frontend configuration, source control or database rows. Keep the policy-management private key outside this application/worker: it is not requested or used. Both root quorums must each contain exactly one authorization public key with threshold one, no user/nested members, and distinct public keys. Configurations outside that model fail closed.

5. Redeploy after secrets are set. Enable the authorization flag only for a controlled test. Open an existing active paid membership from the creator's Subscribe dialog, review the purchased price and permission warning, select the consent checkbox and authorize. Privy may prompt the owner for permission. Verify the UI says permission verified and automatic charging disabled.
6. Test with two independent creator subscriptions: distinct signer/policy IDs, exact purchased prices, exact recipient addresses and 90/10 shares. Revoke one agreement and confirm its quorum no longer exists through Privy's official API/dashboard while the other's permission remains intact. Test full membership cancellation: access ends immediately and provider revocation completes. Revoke-only must preserve already-paid access. Verify normal wallet sending/export remain available. No test should require running an automated transfer.
7. Confirm creation/attachment/revocation with the real Privy application before describing this stage as live-tested. These flows have automated mocked-provider/database tests, but have not been executed against the owner's live Privy application by Codex. If deletion of an attached quorum is rejected by the provider/account configuration, keep authorization disabled and resolve that limitation before rollout; the UI records pending revocation rather than claiming success.

The connected Supabase MCP session does not currently target the THESIS project. This migration was tested in local PostgreSQL-compatible fixtures and must be applied/verified in the correct Cloud SQL editor. No live wallet permission or financial transaction was changed during development.

## Consent and provisioning

The browser submits only the subscription ID, request ID and acknowledgement version. The server derives price/plan, verified wallet ID, payer and creator addresses from existing records, with server-configured treasury and separate provider owner IDs. Sensitive writes verify both the authenticated THESIS account and its still-live Supabase session. The original successful subscription payment and a current paid period are required.

A parent-row lock serializes setup with cancellation. The server reserves provisioning before any provider mutation. An agreement permits one policy and one distinct signer quorum, with immutable snapshots and unique provider IDs. Provisioning uses the billing root's public key to create a separate single-key quorum for each subscription, not the root quorum itself. Policies belong to the separate policy-management owner. No root wallet policy is changed.

Before returning IDs for attachment, the server checks the actual signer key and exact policy restrictions. The client uses official `useSigners().addSigners({address,signers:[{signerId,policyIds:[policyId]}]})`. Confirmation independently verifies the Privy custom-auth account linkage, index-zero embedded Solana wallet, signer override, policy ownership and every executable condition. It records `authorized_at`; the operational agreement stays `disabled` because execution is not enabled. Clients cannot confirm consent or write private records through Supabase directly.

The consent UI explains that later scheduled billing can use these permissions without a fresh wallet signature. It explicitly states that provider restrictions alone are not a monthly spending cap and that charging is currently off. Creator price changes do not alter purchased subscription terms.

## Restrictions and remaining billing work

The only allowed instructions are Solana native-USDC `TransferChecked` instructions with the pinned source ATA/authority, exact creator/THESIS destination ATAs and exact 90/10 amounts. All other instructions/methods default to deny. Restrictions are signer overrides; normal owner sending/export are preserved. Recipient token accounts must already exist when later billing begins. This stage does not create them, send funds or estimate a renewal transaction.

**These restrictions apply per instruction, not per calendar month or whole transaction.** Repeating an allowed instruction is not independently capped by Privy. The future backend must validate the complete transaction, bound fees, reserve each period durably, prevent overlapping charges and reconcile uncertain broadcasts before retrying. Privy's documented stateful policies currently cover Ethereum RPCs with short rolling windows, not strict Solana monthly allowances. Strong protection against a compromised billing key requires an independently enforced on-chain allowance. Do not enable an automatic charging worker merely because consent is recorded.

The existing renewal-attempt insertion guard still raises `Renewal execution is not enabled yet`. Confirming consent creates neither an attempt nor a paid subscription period. The future worker, settlement and scheduler are a separate stage.

## Cancellation and interrupted setup

Cancellation first ends membership and stops the database agreement. Provider revocation then deletes **only its distinct signer quorum**, signed through Privy's official authorization utility using the billing application key. The server confirms a provider `404` before marking revoked. It never calls the React SDK's remove-all-signers method and never deletes either root quorum. An unresolved provider response leaves `revocation_pending`; the owner can retry even with the authorization flag turned off. Stopping only renewal permission retains already-paid access. A stopped agreement cannot restart; a new subscription needs new consent.

A cancelled or timed-out provider POST is not blindly repeated. `reserved`/`policy_recorded` without complete IDs requires operator reconciliation. IDs are persisted before returning them for wallet attachment. If signer creation completes but its database write loses a cancellation race, the server attempts to revoke that never-attached signer. An unattached orphan policy/quorum is not wallet authorization, but still needs cleanup.

For interrupted setup, inspect the private agreement state/token and Privy's resource inventory using the THESIS app. Match the subscription-specific name, policy owner, full restrictions, signer public key and creation time; never attach an unverified guessed ID. Do not update rows to `authorized` or bypass guards. An uncertain POST whose ID was not saved needs explicit operator recovery/cleanup; automatic retries remain blocked. Do not rotate owner IDs or billing key membership while active consent exists without first planning revocation/reconciliation. Provider changes may make old permissions require manual support.

## References

- https://docs.privy.io/wallets/using-wallets/signers/add-signers
- https://docs.privy.io/wallets/using-wallets/signers/remove-signers
- https://docs.privy.io/api-reference/key-quorums/create
- https://docs.privy.io/api-reference/key-quorums/get
- https://docs.privy.io/api-reference/key-quorums/delete
- https://docs.privy.io/controls/authorization-keys/using-owners/sign/utility-functions
- https://docs.privy.io/api-reference/policies/create
- https://docs.privy.io/api-reference/policies/get
- https://docs.privy.io/controls/policies/stateful-policies
