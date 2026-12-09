# THESIS Market Consensus

The compact card appears after Inspect selects a token in the existing Token
Explorer right-hand panel. On full catalog and on-chain token pages, the same
card appears below the price chart and provider attribution, above the thesis
feed. The header, search, shortcuts, market list, tabs, existing quotes, charts
and research links retain their styling. No sample numbers are used in the live
card. Supporting methodology and contributing-thesis links are collapsed initially.
Full-page on-chain consensus uses the validated network and normalized contract
even when the quote provider fails; invalid identities do not request consensus.

## Population and metrics

- Identity is an exact catalog ID, or a validated network/contract pair. These
  populations remain separate even when a catalog coin represents the same asset.
  No ticker matching or cross-network contract merging occurs. EVM addresses are
  normalized; Solana addresses remain case sensitive.
- Use one server calculation timestamp and a rolling 30-day publication window,
  inclusive at its start and excluding future publications. Select non-demo,
  publicly readable published/resolved records. Select each author's latest
  publication by created_at, breaking ties by ID descending. Only then exclude
  resolved, expired (deadline <= calculation time), missing-deadline, invalid
  direction and reserved test records. Never revive an older opinion. Appended
  updates do not refresh publication age.
- Existing technical-test headings starting with `TEST ONLY:` or `TEST THESIS`
  (case insensitive) are reserved exclusions. `is_demo` is the explicit database
  marker. Ordinary titles containing the word "test" are not automatically
  excluded. Test content should use that marker or a reserved heading. Authors
  with a latest reserved test publication do not contribute an older thesis.
- Each author contributes one vote, regardless of access tier, conviction,
  followers, payment or historical accuracy. Main percentages use author counts,
  rounded to whole percentages; bearish is the complement so they sum to 100.
  With no authors, shares/averages are null rather than a synthetic 50/50.
- Conviction is the arithmetic mean of valid scores from 1 through 10, separately
  per side, rounded to one decimal. Missing/invalid scores do not remove the vote
  and are excluded only from the average; expose the score count in methodology.
- Recency-weighted bullish share is separate from the headline split. Each
  selected author's weight is `2 ** (-ageDays / 7)`. Show the proportion of bullish
  weights and the number of contributors published in the last 7 days.
- No authors: No active consensus. Under 5: Limited participation. Otherwise use
  the unrounded ratio: >=60% bullish gives Bullish lean; <=40% gives Bearish lean;
  the rest gives Mixed outlook. These are descriptive thresholds, not statistical
  confidence levels. One account is not necessarily one person.

## Access, freshness and limits

Reads use the existing anonymous, session-less Supabase public client and RLS,
not an admin/service-role client or the authenticated reader's private access.
The explicit column allowlist includes only identity, public headline/slug,
author ID for grouping, public direction/conviction, publication/deadline and
status/demo fields. No private research, target, evidence, protected versions,
settlement terms, wallet data or credentials are selected. The response contains
aggregates and selected public headline/slug/direction links, not raw author IDs
or source rows. Premium/Super metadata receives the same weight as free research.

The query does not depend on a working price provider. Paginate matching rows in
500-record pages with exact counts, stable ordering and a fixed timestamp. Reject
provider errors, changing counts, duplicated IDs, incomplete pages and populations
over 10,000 records instead of displaying a partial consensus. This bounded reader
is intended for the first version; larger populations need database aggregation.
Separate reads are not a database snapshot transaction; concurrent visibility
changes can require a retry. No claim of representing the broader market is made.

The card refreshes every five minutes while open and refetches stale data when
focused/remounted; cache staleness is 60 seconds. Identity-scoped keys prevent one
token's numbers appearing for another. Errors hide cached percentages and expose
a read-only retry. The calculation timestamp appears in the methodology.

Consensus is published opinion, not verified accuracy, settlement evidence or a
prediction of returns. No thesis, grading rule, proof, job or metric is written by
this feature. There is no database migration or production deployment in this PR.
