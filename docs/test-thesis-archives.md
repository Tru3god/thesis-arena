# Test thesis archiving

Archiving uses administrative `archived_at` / `archive_reason` metadata.
Original content, publication timestamps, settlement rules, outcomes, paid entitlements,
payment receipts, evidence and on-chain proofs are preserved. Anonymous and authenticated
clients cannot set or remove archive metadata.

Public home/explore/discovery/token feeds, profile publications, related research,
featured research, collections and liked lists exclude archived rows before pagination
where those queries paginate theses. Saved links and direct thesis pages remain available,
including the existing protected-content authorization checks.
Profile publication/outcome/accuracy counts, activity and portfolio engagement totals
exclude archived rows. Settlement jobs are not rewritten or force-processed.

Apply the schema migration before deploying the application filters.
Archiving itself is a separate administrator operation, never an ID-bearing schema migration.

## Owner-approved production selection, 10 December 2026

- 983d4641-4660-4bbf-9ddc-d6da26ce88a3
- 05f8d7e8-7509-4b7e-974f-142224c5f48f
- 5ead8425-47c9-40cb-8a16-daa0b2ad8a63
- c57594dd-f5b8-4a69-8639-d1ba791d61ea
- b68d6a87-9ca5-4833-84d0-52d2f9efcf4f
- 95f52ed0-7178-4518-9ce9-a0d19546b997
- 8254ecf8-a1c4-43cf-b233-a1545614cad2
- 551955b6-af0d-4b84-acc1-b91bbfdbf241
- 33409d87-83da-4eac-95b7-0c3292965616
- a51f98c0-e3e8-4740-a775-bc351cdec808

Keep all other records, including the ZEC thesis `9800c93c-72b2-40d7-9ccc-f99ffeb7f9cb`
and live paid automatic verification test `1bf70793-6932-4a73-a3a6-0e51410c8a72`.

For this exact batch, use an explicit ID list, assert exactly ten matching records,
and update only archive metadata with reason "Owner-confirmed test publication".
Verify the before/after digest of every other thesis field and all proof records.
Verify the monitored paid test's terms, proof and job remain unchanged.

Archiving the resolved SOL test removes its contribution to @tru3god's eligible/correct
counts. This administrative exclusion is not a new settlement result. The paid verification
monitor must use the adjusted baseline and continue to attribute only its pinned test.

## Validation

- `node --test scripts/test-thesis-archives-database.mjs`: admin-only metadata,
  restoration, preserved records, exclusions from statistics/activity, active records retained.
- Feed/ranked/consensus request tests check archive filters alongside identity and pagination.
- Production verification must check exact batch size, retained records, immutable/proof digests,
  and adjusted profile metrics after the administrative operation.

