# Fresh development backend

This is an explicit development snapshot for an **empty, disposable Supabase backend**.
It supplies the missing Stage B application baseline before 39 reviewed schema upgrades.
It is not a production restore, a complete historical migration chain or a replacement
for Supabase Auth/Storage installation.

## Generate and review the plan

From a complete repository checkout, install the committed dependencies:

```sh
bun install --frozen-lockfile
bun run backend:bootstrap:plan --output /tmp/thesis-development.sql
```

Generation is local only: it neither connects to a database nor accepts credentials.
Choose a new output filename each time; existing files are not overwritten. Review
the generated SQL and the printed SHA-256 before applying it.

The manifest records source commit `ff4399ea68440a8eb9ed184769456c6d8cd66e09`,
every migration's normalized SHA-256 and the one excluded operational migration.
Generation rejects changed, added, missing or reordered migrations until reviewed.
The baseline and all upgrades execute in one transaction. The database records a
private receipt at `thesis_private.development_bootstrap`.

## Start a separate empty backend

Use a new local Supabase project in a separate empty directory, **outside this
repository's migration directory**. This avoids automatically replaying the additive
migrations before their baseline. Do not reset, link or reuse an existing application
database.

```sh
mkdir thesis-disposable-backend
cd thesis-disposable-backend
npx supabase@3.6.0 init
npx supabase@3.6.0 start
```

The standard local runtime requires Docker. Consult the
[Supabase runtime guide](https://supabase.com/docs/guides/local-development/docker-and-native-runtimes)
for supported alternatives. Supabase Auth, Storage, their metadata tables and the
platform API roles must already exist before applying the generated application SQL.

From that separate local project directory, explicitly apply the reviewed file:

```sh
npx supabase@3.6.0 db query --file /tmp/thesis-development.sql
```

Alternatively, use your **own disposable hosted development project**, after considering
its cost. Apply the file in that project's SQL editor as the database owner, or use
the CLI's explicit remote target:

```sh
npx supabase@3.6.0 db query --remote=YOUR_DISPOSABLE_PROJECT_REF --file /tmp/thesis-development.sql --yes
```

Check the target yourself before execution. Never use the production project.
The SQL refuses existing public tables/views/sequences, THESIS schemas or Auth accounts;
it does not delete them. Only the database owner can execute setup. A later error
rolls the entire transaction back.

## Configure and verify the app

Return to the application checkout. Copy `.env.example` to `.env.local`
and enter this development backend's own matching public/server values. Configure local
Auth redirects. Use your own server-only CoinGecko credentials and, if exercising
wallet flows, your own Privy configuration. Keep secrets out of commits and screenshots.

```sh
bun --env-file=.env.local run dev
```

For real acceptance, use disposable development accounts to verify signup/onboarding,
publication, signed-out versus authorised access, avatar upload/download and immutable
originals. A schema test alone does not establish working Auth, REST or Storage APIs.

No accounts, research, consensus participation, outcomes, credentials or payments are
seeded. The snapshot excludes
`20261204151704_prepare_independent_settlement_schedule.sql`
because it configures production-specific cron/Vault scheduling. It does not read or
copy Vault values, invoke workers, deploy Edge functions, schedule settlement, fund
wallets or enable mainnet bounty funding. Automated settlement is not operational
until its separate development-only worker configuration is reviewed.

## Migration history limitation

This snapshot **does not populate Supabase CLI migration history**. Do not subsequently
run ordinary `supabase db push` or `db reset` over it as though all historical
migrations were registered. Future development upgrades need an explicitly reviewed
migration-history reconciliation or a newly reviewed snapshot on another empty backend.
Existing production deployments continue using their existing additive migration process.

## Verification status — 10 December 2026

- Frozen dependency installation passed with Bun 1.4.2.
- Seven isolated PGlite tests passed: all 39 included schemas, empty data, RLS/private
  access, occupied-backend refusal, API-role refusal, tamper detection and transaction
  rollback after a late failure.
- The existing Stage B upgrade control passed 38/38.
- Full local Supabase acceptance remains **pending**. In the verification environment,
  no Docker/Podman engine was available; CLI 3.6.0's native runtime could not download
  PostgreSQL because both official artifact sources failed DNS resolution.
- Real Auth/REST/Storage API behaviour and the full clean-checkout browser rehearsal
  have therefore not been established. No production database was changed.

Run the isolated bootstrap checks with:

```sh
node --test scripts/test-development-bootstrap.mjs
```

They are also included in `bun run test:database`. Auth/Storage scaffolding
exists only inside the test harness; the generated plan never creates substitute
platform services. The [original verification report](clean-backend-verification.md)
retains the earlier missing-baseline failure and full-stack environment blocker.
