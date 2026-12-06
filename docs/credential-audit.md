# Repository credential audit

The full-history scan runs in GitHub Actions because local working copies may be
snapshots without the actual remote Git history. Do not substitute a snapshot scan
for the remote result. The repository remains private until findings are reviewed.

## Scope and method

The workflow fetches all available branch heads, tags and pull-request head refs
into an unshallowed checkout, then scans their reachable Git history and an archive
of the current tracked files. Report coverage includes the exact scanned head,
reachable commit count, ref counts and unique blob counts/bytes. Unreachable objects,
external LFS content, issues, discussions, workflow logs and other external artifacts
are not covered. Files over 5 MiB in the supplemental object check block a clean
result and require separate review.

Gitleaks **v8.30.1** is downloaded from its official release and checked against the
pinned SHA-256 `551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb`.
The scan uses vendor default rules plus explicit CoinGecko, Supabase secret-key
and Privy app-secret patterns, with recursive decoding to depth two. Project ignore
files and inline `gitleaks:allow` comments cannot suppress this audit. A supplemental
Git-object pass identifies 64-byte Solana JSON keypair arrays, including deleted files.
No credential is tested against a live provider.

Raw scanner reports are confined to an automatically removed temporary directory.
Scanner stdout/stderr is suppressed. The only uploaded report and printed locations
contain allowlisted rule, file, line, commit/object and classification metadata — no
credential values, matched lines, raw matches, author messages or source excerpts.
The report is an Actions artifact retained for 14 days.

## Triage

Only complete legacy Supabase JWTs with the narrow public `anon` claim shape and
modern `sb_publishable_` browser keys are classified as intentionally public keys.
They still require appropriate database RLS and permission controls. Service-role
JWTs, `sb_secret_` values, vendor API keys, private keypairs and unknown findings
remain review-required and fail the job. Test-file paths are not blanket exclusions.
Exact generic-rule/path/value fingerprints are classified as reviewed nonsecrets:
ordinary `cancellation/refund` prose in `docs/interface-polish-review.md` (and the
identical literal in its audit regression test), the public
Privy application ID used as a removal marker in `scripts/test-no-wallet-build.mjs`,
and the public Solana USDC mint address in the direct-checkout migration. The report
retains their locations. Any other value, rule or path still requires review.

A clean pattern scan is evidence for review, not a guarantee that every possible
secret format has been recognized or a credential was never exposed elsewhere.

Before changing repository visibility, review the exact run's coverage, all remaining
findings and any report limitations. If real private credentials are found, resolve
rotation/revocation and publication remediation explicitly. Preserve the connected
Lovable project's published Git history; do not force-push rewritten history as an
automatic cleanup step.

## Reproduce

With a full checkout that includes the intended refs and the checksum-verified binary:

```sh
GITLEAKS_BIN=/path/to/gitleaks python3 -m unittest discover -s scripts -p 'test_audit_git_history.py' -v
python3 scripts/audit-git-history.py --binary /path/to/gitleaks --config .github/gitleaks-history.toml --out /tmp/thesis-credential-audit.json
```

Exit 0 means no review-required finding or oversized blob was reported in the scanned
scope; exit 1 means review is needed; exit 2 means the scan was incomplete. Do not
commit raw reports or treat a failed/incomplete scan as clearance to publish.

## Completed remote checkpoint

[Actions run 47714445434](https://github.com/Tru3god/thesis-arena/actions/runs/47714445434)
completed successfully at `2026-12-06T23:09:25Z` on the PR merge checkout
`064845a8fe337eb36369f44313ca4fb4019d7a63`.
It covered 332 reachable commits, 106 branch refs, 104 PR heads, zero tags and
1,350 unique blobs (18,575,341 bytes), with no oversized blobs.

The sanitized report contained two public Supabase publishable-key matches and
seven reviewed nonsecret matches (current-tree and historical occurrences of the
three literals described above, including the regression fixture). Zero findings
remained review-required; no private credential or Solana JSON keypair was detected
by the configured checks. All six audit tests passed in the same run. This is a
checkpoint of that exact fetched scope, subject to the limitations above, rather
than a claim about inaccessible Git objects or external systems. Later commits
receive their own audit run; retain its sanitized artifact when publishing.
