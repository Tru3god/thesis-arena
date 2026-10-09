# Restricted renewal authorization: preparation

This PR supplies the policy builder and read-only provider verification for the next recurring-payment integration. It does not complete user authorization: no signer is provisioned/attached, no consent endpoint or UI is enabled, no renewal agreement is activated and no recurring payment executes. The deployed renewal foundation remains disabled. Existing authentication, wallet sending/export and one-month checkout are unchanged.

## Provider setup needed before connecting consent

In the THESIS Privy application, go to Wallet infrastructure → Authorization keys. Create a dedicated billing authorization key/quorum and a separate policy-management owner key/quorum. Record both public quorum IDs. Keep the policy-management private key separate from the billing worker; a compromised billing worker must not be able to expand its own policy.

Do not paste either private authorization key into chat, frontend variables or Supabase rows. A future billing worker will require its authorization private key in a backend secrets manager. No private signing key is used or required by the code in this PR. Wallet private keys remain entirely with Privy's official wallet infrastructure.

Before consent can be completed, implement server provisioning of a distinct signer quorum and policy for each subscription, backed by the dedicated billing public key, with the separate policy owner. Verify Privy supports provisioning these resources in the application's account. One signer supports one override policy; reusing the same signer and changing its policy for another creator would replace previously agreed permissions. Do not do that.

## Policy restrictions

The builder accepts only valid distinct payer/creator/treasury wallets and the supported subscription amount range. It derives their native USDC associated token accounts. Its only allow rules are `signAndSendTransaction` with SPL `TransferChecked`, the native USDC mint, the payer's source account and authority, and exact creator/THESIS amounts to their pinned recipient token accounts. All other instructions/methods default to deny: no arbitrary SOL transfer, approval, burn, close account, export or message signing. Do not assign this policy to the user's root wallet: use a signer override so normal sending and export remain available.

The policy intentionally does not permit creating recipient token accounts. Those accounts must exist before recurring authorization; provision them through a separately user-confirmed transaction if needed. It does not permit compute-budget adjustments, account creation or memos. The later renewal worker must use a compatible minimal transaction and independently bound network fees.

These rules constrain individual instructions, not the number of instructions or calendar-month total. They do not independently guarantee exactly one 90/10 payment per month. The later backend must verify the complete transaction, enforce durable period claims/idempotency and reconcile uncertain broadcasts. Privy's documented stateful aggregations currently cover Ethereum RPCs with rolling windows up to 72 hours, not strict Solana monthly allowances. If stronger protection against compromise of the billing key is needed, use an independently enforced on-chain subscription allowance before enabling charges.

## Verification and cancellation

The verifier first checks the active THESIS user and the provider's custom-auth linkage to their index-zero embedded Solana wallet. It reads the actual wallet's signer and single override policy, then reads the policy through Privy's official API. The installed server SDK omits policy ownership, so the additional read verifies the owner too. Missing ownership, extra/weaker rules, missing policies and mismatched wallets fail closed. Provider errors are sanitized; response bodies, authentication headers and secrets are never logged or returned.

Future callers must derive terms and provider IDs from immutable backend records, not accept them from the browser as authoritative. This helper is intentionally not exposed as a server endpoint and does not itself grant access or record consent.

The installed React `removeSigners({address})` removes every signer. The guard permits using that method only when the agreed signer is the sole signer. Multi-subscription cancellation must remove only its signer through an officially supported selective update or revoke its separate quorum/policy, then confirm provider revocation. Do not remove unrelated permissions. Database cancellation remains immediate while provider revocation is pending; already broadcast transfers still require reconciliation.

## Remaining implementation

After provider setup: authenticated prepare/confirm consent records tied to the purchased terms, explicit checkbox consent, official `useSigners().addSigners`, backend provider verification before marking authorized, selective revocation and recovery. Only then add the backend renewal claim/settlement flow and scheduler. Test real provider consent/revocation with the owner before enabling billing. No new SQL or environment toggle is needed merely to merge this preparation PR.

References:
- https://docs.privy.io/wallets/using-wallets/signers/configure-signers
- https://docs.privy.io/wallets/using-wallets/signers/add-signers
- https://docs.privy.io/wallets/using-wallets/signers/remove-signers
- https://docs.privy.io/controls/policies/overview
- https://docs.privy.io/controls/policies/stateful-policies
- https://docs.privy.io/api-reference/wallets/get
- https://docs.privy.io/api-reference/policies/get
