# Solana USDC tips rollout

This phase adds only thesis tips: 90% directly to the publisher's verified Privy Solana wallet and 10% directly to THESIS. One transaction contains both transfers and a unique tip memo. THESIS never signs for users or holds their private keys. Subscriptions, purchases, escrow, rewards and automatic payouts remain disabled. Historical commerce tables remain untouched.

## 1. Inspect the actual Cloud database

Use the SQL editor for the existing THESIS Lovable Cloud project (`zeppwpskrwjknwoevgsc`). The connected standalone Supabase project has a different reference; do not apply this migration there. A live schema audit cannot be performed through that connection.

Run `supabase/check_thesis_tips.sql` in full. Every boolean must be true. If the tip table already exists or the author/wallet schema differs, stop and inspect; do not drop or overwrite it. Review database recovery coverage before live schema changes.

## 2. Apply and verify the additive migration

After merging, open `supabase/migrations/20261009015707_thesis_usdc_tips.sql` on GitHub, click **Raw**, and run the complete file once in the THESIS Cloud SQL editor. It creates one tip table with participant-only receipt reads, no client financial writes, integer split constraints, immutable economic terms and finalized receipts, unique signatures, and preparation rate limiting. It never drops, truncates or recreates existing tables.

Run `supabase/verify_thesis_tips.sql`. All booleans must be true. Run the Security Advisor against this actual project. Confirm the existing service-role backend can access the new table through the Data API; this migration explicitly grants only the required server privileges. Wallet metadata continues to use its existing ownership protections.

## 3. Configure the server

Set these in Lovable Cloud's server environment, alongside the already-working wallet server configuration:

| Name                          | Value                                                                                                                               |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `THESIS_TIPS_SOLANA_TREASURY` | The THESIS treasury's **Solana wallet public address**, not a private key, token mint, USDC token-account address or an EVM address |
| `THESIS_TIPS_ENABLED`         | Keep `false` until the migration, verification and treasury address are checked; set `true` for the controlled live test            |

The existing backend also requires `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, Privy configuration and the existing Solana RPC configuration. Reuse them; no new signing key or seed is needed. Do not prefix treasury configuration or service credentials with `VITE_`. The browser receives only the prepared public receiving addresses and unsigned transaction, never service credentials.

The treasury address is snapshotted into each quote. Changing it only affects new tips. Turning the feature off blocks new quotes; it does not prevent verification of already-sent transactions. Publishing code alone does not apply the SQL or configure the treasury.

## 4. Controlled acceptance test

Use two different real THESIS accounts with initialized embedded Solana wallets. The tipper must hold **native Solana USDC** (mint `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`) and enough SOL for the network fee and creation of up to two receiving token accounts. The displayed multi-chain Cash Balance is a valuation, not a pooled spendable USDC account.

1. Open a genuine published thesis and choose **Tip USDC**. Demo theses have no tip action; self-tips are blocked.
2. Enter `1` USDC and choose **Review tip**. Confirm the publisher gets `0.9` USDC, THESIS gets `0.1` USDC, receiving addresses are correct, and SOL fees/account-creation costs are displayed separately.
3. Choose **Confirm and send tip**, then approve the Privy transaction. Never auto-approve or initiate transactions on behalf of the user.
4. The app shows awaiting verification until the RPC returns a finalized matching transaction. Use the explorer link to confirm both transfers. Verify actual balance changes for all three wallets and exactly one finalized receipt.
5. Close/reopen the dialog during pending verification: it must retry verification without signing or deducting another tip. Refresh wallet balances and inspect the recorded receipt. Retry verification after an RPC outage.
6. Test insufficient USDC, insufficient SOL, rejected signing, expired estimates, another user trying to access the receipt, and duplicate signature rejection. A failed on-chain transaction transfers no tip, though its network fee may be charged.

Amounts are currently limited to 0.10–10,000 USDC and at most five fractional digits so the 90/10 split is exact in USDC's six-decimal integer units. The source is one spendable verified USDC token account; multiple smaller source accounts must be consolidated first. No conversion or bridging is performed.

## Recovery and limits

The app stores only an intent ID and submitted transaction signature locally for recovery, keyed by account and thesis. The database keeps authoritative server-created terms and verification receipts. After an ambiguous signing error, it does **not** offer an automatic second payment. Users can supply the wallet transaction signature for verification; only clear an unsigned pending attempt after checking that no transaction was sent. If browser storage is unavailable, signing is blocked before initiating the transfer.

Finalized verification compares every account, permission and instruction against the prepared transaction, including mint, two destinations, exact amounts and tip memo; only a blockhash refresh is tolerated. Confirmation requires a finalized transaction with no chain execution error. Invalid or unrelated signatures cannot create successful receipts. Verification currently runs when the user's tip dialog is open, rather than through a scheduled reconciliation job. A closed dialog can delay the database receipt, while on-chain transfers settle independently; reopening resumes verification.

Local validation covers split arithmetic, atomic instruction construction, altered payload rejection, insufficient funds, RLS, write denial, signature replay protection, immutable receipts, rate limiting, explicit confirmation and recovery. Live transfers and wallet balance changes require the acceptance test above; they have not been performed by Codex.

References: [Privy Solana signing](https://docs.privy.io/wallets/using-wallets/solana/send-a-transaction), [Solana transaction lookup](https://solana.com/docs/rpc/http/gettransaction), [Supabase RLS](https://supabase.com/docs/guides/database/postgres/row-level-security), [Circle USDC addresses](https://developers.circle.com/stablecoins/usdc-contract-addresses).
