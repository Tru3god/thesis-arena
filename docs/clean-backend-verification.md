# Clean-backend installation verification

Checked on **10 December 2026, 17:14–17:16 Africa/Lagos** against the documentation
and source at `7556c928ce0396da1d6f8b00e8af2e94ceb70472` (PR #124).

**Result: blocked for a clean backend.** Dependency installation succeeds, but
the committed additive migration chain cannot initialise an empty THESIS schema.
A full local Supabase service run could not be completed in this environment.

## Executed checks

| Check                            | Result              | Scope                                                                                                                                                                                                                                                                                                           |
| -------------------------------- | ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fresh dependency directory       | Passed              | GitHub-sourced committed `package.json`, `bun.lock` and `bunfig.toml`; Bun 1.4.2 installed 1117 packages with `--frozen-lockfile` in 16.62 seconds. This was not a full Git clone/browser run.                                                                                                                  |
| Empty application schema         | Blocked, reproduced | PGlite 0.3.14 started with zero public tables. Executing the first committed migration raised SQLSTATE `P0001`: `Missing Stage B table profiles. Refusing to initialize a different database.` After rollback there were still zero public tables.                                                              |
| Existing-baseline control        | Passed: 38/38       | `node --test scripts/test-database.mjs` with the committed Stage B fixture and verification SQL. This demonstrates an upgrade from that baseline, not creation of a fresh hosted Supabase project.                                                                                                              |
| Full local Supabase              | Environment-blocked | No Docker/Podman engine was available. Supabase CLI 3.6.0 initialised a separate unlinked local native-runtime project, but could not download its PostgreSQL artifact: DNS `EAI_AGAIN` for both GitHub and the official S3 fallback. No full Auth/REST/Storage stack or app end-to-end result was established. |
| Production or cloud provisioning | Not performed       | No hosted project or branch was created, and production was not queried or changed in this verification. No production account, publication, migration, job, credential or payment was touched.                                                                                                                 |

## Root cause

The first migration is
`supabase/migrations/20261003190542_complete_thesis_architecture.sql`.
Its opening guard requires all five existing Stage B tables:

- `public.profiles`
- `public.theses`
- `public.thesis_updates`
- `public.thesis_comments`
- `public.thesis_votes`

It also requires the original author/immutability triggers before applying the
upgrade. This is intentional protection for an existing backend.

The baseline fixture is under `supabase/tests/fixtures/stage-b.sql`, outside
`supabase/migrations/`. Test scripts load it explicitly. Normal migration replay
does not. The current README correctly requires an already configured compatible
backend; it is not a verified empty-project installation recipe.

The isolated result used PostgreSQL-compatible PGlite, not real Supabase Auth,
PostgREST or Storage. The guard's missing-table condition is independent of those
services, but the missing full-stack execution must not be reported as a pass.

## Reproduce the empty-schema check without production access

After installing the committed dependencies, run this from the repository root.
It uses an in-memory database and no network/database credentials:

```sh
node --input-type=module <<'JS'
import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
const db = new PGlite();
try {
  const sql = await readFile(
    "supabase/migrations/20261003190542_complete_thesis_architecture.sql",
    "utf8",
  );
  try {
    await db.exec(sql);
    console.log("Migration applied");
  } catch (error) {
    console.log(error.code, error.message);
    await db.exec("ROLLBACK");
  }
  console.log((await db.query(
    "SELECT tablename FROM pg_tables WHERE schemaname='public'",
  )).rows);
} finally {
  await db.close();
}
JS
```

Observed output:

```text
P0001 Missing Stage B table profiles. Refusing to initialize a different database.
[]
```

The baseline control command is:

```sh
node --test scripts/test-database.mjs
```

Its 38 passing cases include the intentional refusal of an empty unrelated
database. Passing that test does not turn the additive upgrade into a bootstrap.

## Required before marking clean installation complete

1. Add and review an explicit fresh-development bootstrap path that establishes
   the original baseline before the additive upgrades, or supply a complete,
   verified historical schema chain. Do not remove the existing production guard
   to conceal missing prerequisites.
2. Verify Auth, Storage, grants/RLS and the full upgrade sequence on a disposable
   empty Supabase instance with no production data.
3. Rehearse the README from a complete clean checkout: install, configure local
   services, load app, sign in with disposable test accounts and exercise the
   core research/access flow. Keep worker scheduling and payments disabled unless
   separately required for an isolated test.
4. Record exact versions, commands and results. Only then mark clean-backend
   installation passed.

Supabase CLI setup/runtime reference:
[local development](https://supabase.com/docs/guides/local-development/cli/getting-started)
and [Docker/native runtimes](https://supabase.com/docs/guides/local-development/docker-and-native-runtimes).

## Follow-up: guarded development snapshot

The [fresh-development setup](development-bootstrap.md) now supplies the missing
baseline before 39 schema upgrades and passes seven isolated schema/guard tests.
Production scheduling is excluded and Supabase CLI migration history is not populated.
The original failure above remains accurate for unbootstrapped migration replay.
Real Supabase Auth/REST/Storage and clean-checkout browser acceptance are still pending
because of the recorded runtime artifact-download blocker. No production changes were made.
