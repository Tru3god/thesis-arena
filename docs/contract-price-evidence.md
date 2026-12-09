# Contract-specific outcome review

For new CoinGecko automatic policies, publication-time pool pinning and deployment
requirements, see [CoinGecko verification rollout](coingecko-verification-rollout.md).
This page describes the separate independent-review evidence controls.

The resolution panel's price-check button now uses the original saved network and
contract for on-chain predictions. It supports Solana, Ethereum, Base, BNB Chain,
Arbitrum and Polygon. A contract prediction never falls back to a same-ticker
Coinbase instrument. Non-contract Coinbase checks and their saved review records
retain their existing format.

Legacy contract checks read CoinGecko Pro or Demo credentials from the existing server configuration. New CoinGecko-policy publications require Analyst credentials and the 48-hour policy described in the rollout guide.
Requests use headers; neither credentials nor upstream error bodies enter the
public evidence. The legacy path does not require another settlement schedule. The new Analyst policy requires the coordinated migrations in the rollout guide.

## Legacy independent-review evidence

- Before expiry: the latest fully completed one-minute USD pool candle.
- After expiry: the exact final fully completed one-minute candle before the
  original deadline. Its start must be on or after publication.
- Original network/contract, checked pool address, token side, raw OHLCV,
  observation/check times, current pool reserves, provider URL and numeric target
  comparison are displayed and can be attached to an approved independent review.
- The initial check selects the highest-reserve matching pool among CoinGecko's
  returned pools. Approval refetches that exact pool and verifies its token
  relationships again, rather than silently selecting a different pool.

Missing, duplicate, inconsistent and zero-trade required candles fail the check.
Empty intervals are explicitly disabled; nearby candles never substitute for the
required minute. Provider errors leave the thesis unresolved. A failed new check
clears the previous preview and disables its attachment control.

## What this completes and what remains

An independent reviewer can now obtain contract-specific evidence for overlooked
tokens and attach it to the existing immutable review record. The existing review
RPC still checks reviewer membership, prevents self-review and updates accuracy
only for approved, eligible correct/incorrect outcomes.

The independent-review evidence check does not automatically settle contracts. Its pool is
selected at review time, not fixed at publication. A pool candle is not a global
token price or proof that a target was reached earlier. Reviewers must verify the
original wording, invalidation conditions, timing and pool suitability before
approving any outcome or accuracy eligibility. Illiquid/manipulated pools and
historical coverage limits can make a prediction unresolvable.

New automatic contract predictions use a separately saved, publication-time
pool/oracle rule and complete one-second coverage semantics described in the rollout
guide. New discretionary catalog checks use hourly closes and contract checks use
one-second closes; both wait 48 hours after the close. Existing saved evidence
and Coinbase rules retain their original format. Solana hash anchoring is separate
from verifying a prediction outcome.

## Validation

Provider and UI tests cover exact deadline selection, quote-side tokens,
network/contract mismatches, EVM address casing, Solana case sensitivity, pinned
approval pools, missing/duplicate/zero-volume data, malformed provider responses,
outages, identity routing and legacy Coinbase evidence. Validation completed:
649 tests across 91 suites, the resolution database script (20 checks), TypeScript
typechecking and the Cloudflare production build. Provider tests use controlled
responses; they do not establish live API availability or deployed reviewer setup.

Live acceptance: with the server's own CoinGecko credentials configured, use a
genuine contract-linked publication as its author or designated reviewer. Check
the displayed identity and source, then use a separate reviewer account to approve
an eligible outcome and confirm its evidence and profile denominator. Do not
fabricate results or backdate publications for a demonstration.

Provider contracts:

- https://docs.coingecko.com/reference/top-pools-contract-address
- https://docs.coingecko.com/reference/pool-ohlcv-contract-address
