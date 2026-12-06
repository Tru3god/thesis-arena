# Solana wallet check

The wallet page includes an optional **Test Solana signing on devnet** section.
This is a diagnostic, not thesis anchoring and not evidence of production wallet reliability.
No database migration, server secret or mainnet transaction is required.

## Run the live check

1. Sign in to THESIS and open `/wallet`. Wait for the embedded wallet to be ready.
2. Expand the test section. Fund the displayed address with **devnet test SOL**
   using the official faucet; mainnet SOL cannot pay a devnet fee.
3. Prepare the check. Inspect its generated message and estimated devnet fee.
4. Approve the checkbox, click **Approve and sign devnet memo**, then approve the
   request in Privy's wallet interface. Reject any unexpected network or instruction.
5. Open the returned devnet explorer link. Use **Check devnet confirmation** until
   finalization. The server checks devnet genesis, successful execution, the exact
   transaction signature, wallet fee payer and sole signer, one matching Memo
   instruction, and no inner instructions before displaying Verified.
6. Record the transaction signature and result. Separately test wallet rejection,
   an expired preparation, reload after submission and connection recovery.

The payload is a fixed-format random test message. It contains no thesis or
private information. The transaction has only a Memo instruction and its network
fee. Signing uses the existing Privy sign-and-send hook explicitly on devnet, with
simulation enabled, sponsorship disabled and optimistic broadcast disabled.

Prepared and submitted receipts are saved locally per wallet. There is no
automatic signing, sending, airdrop or resend. If submission fails without a
signature, the state is marked uncertain before opening Privy and survives
reload; inspect devnet activity before explicitly starting another check.
RPC errors remain errors or pending, not verification success.

An actual finalized check validates one devnet execution through the deployed
wallet. It does not establish mainnet reliability, broad RPC availability, or
completion of a thesis hash-anchoring flow. Those need separate validation.

## Automated validation

Focused tests cover devnet-only routing, fixed message construction, owner/session
and expiry guards, approval, uncertain submission recovery, and receipt rejection
for wrong signatures, signers, messages or extra instructions. They use controlled
Privy/RPC responses and are not a substitute for the live steps above.

## Preparation failures

A connected wallet and its mainnet balance do not establish devnet RPC health or
its devnet balance. Preparation runs before Privy signing. The RPC adapter's
sanitized rate-limit, access-rejection and unavailable messages are shown in the
wallet instead of being replaced with an unrelated generic configuration error.
Cloudflare logs tagged `[wallet-memo-check]` identify the failed RPC operation
and preparation/verification phase. They exclude wallet addresses, transaction
signatures, endpoint URLs, keys, provider response bodies and raw exception text.
Unknown failures remain sanitized and direct the operator to those diagnostics.
A successful preparation outside Cloudflare does not prove Cloudflare can reach
the public RPC; investigate its actual logged operation and error before changing
credentials or selecting another RPC.

## Dedicated devnet RPC on Cloudflare

If the public devnet RPC rejects the Cloudflare Worker's requests, configure a
provider endpoint for **Solana devnet**. In the `thesis-arena` Worker's Production
Variables and Secrets, add `WALLET_SOLANA_DEVNET_RPC_URL` as a **Secret** containing
the complete HTTPS endpoint, including the provider key if required, and deploy.
Do not replace `WALLET_SOLANA_RPC_URL`: that setting belongs to mainnet transfers.
Do not put the credential-bearing devnet URL in a `VITE_` variable or a screenshot.

The Memo check uses this server-only setting for preparation and receipt reads.
With no setting it retains the public `https://api.devnet.solana.com` default.
An optional `WALLET_SOLANA_DEVNET_FALLBACK_RPC_URL` Secret enables read failover;
both endpoints must independently pass the devnet genesis check. A mainnet
endpoint is rejected before wallet balances or transaction receipts are queried.
The setting does not activate bounty programs, alter mainnet transfers, perform
airdrops or send transactions. Privy's browser-side devnet signing/broadcast
configuration remains separate and must still be validated by the live check.
