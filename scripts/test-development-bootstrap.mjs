import assert from "node:assert/strict";
import { readFile, mkdtemp, mkdir, cp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { buildDevelopmentBootstrap, sqlStatements } from "./build-development-bootstrap.mjs";

// Supabase-owned APIs are fixtures only. The generated plan never creates or
// replaces Auth/Storage, roles, auth.uid or auth.jwt on a real project.
async function platform() {
  const db = new PGlite();
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA auth;
    CREATE TABLE auth.users(id uuid PRIMARY KEY,raw_user_meta_data jsonb DEFAULT '{}'::jsonb);
    CREATE TABLE auth.sessions(id uuid PRIMARY KEY,user_id uuid,not_after timestamptz);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT jsonb_build_object('session_id',current_setting('request.jwt.claim.session_id',true)) $$;
    GRANT USAGE ON SCHEMA auth TO anon,authenticated;
    GRANT EXECUTE ON FUNCTION auth.uid(),auth.jwt() TO anon,authenticated;
    CREATE SCHEMA storage;
    CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    CREATE TABLE storage.objects(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),bucket_id text REFERENCES storage.buckets(id),name text,owner_id text,metadata jsonb);
    CREATE FUNCTION storage.foldername(text) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$ SELECT (string_to_array($1,'/'))[1:array_length(string_to_array($1,'/'),1)-1] $$;
    ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
    GRANT USAGE ON SCHEMA storage TO anon,authenticated;
    GRANT ALL ON storage.objects TO anon,authenticated;
  `);
  return db;
}
const plan = await buildDevelopmentBootstrap();
async function apply(db, sql = plan.sql) {
  try {
    await db.exec(sql);
  } catch (error) {
    await db.exec("ROLLBACK");
    // Do not let an SQL driver's full query payload flood the test log.
    throw Object.assign(new Error(error.message), { code: error.code });
  }
}
async function tables(db) {
  return (
    await db.query("SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename")
  ).rows;
}

await test("fresh development bundle applies every approved schema migration", async () => {
  const db = await platform();
  try {
    await apply(db);
    assert.equal(plan.applied.length, 39);
    assert.equal((await db.query("SELECT count(*)::int n FROM public.theses")).rows[0].n, 0);
    assert.equal((await db.query("SELECT count(*)::int n FROM auth.users")).rows[0].n, 0);
    assert.equal(
      (
        await db.query(
          "SELECT jsonb_array_length(manifest->'applied') AS n FROM thesis_private.development_bootstrap",
        )
      ).rows[0].n,
      39,
    );
    for (const name of [
      "public.thesis_publication_proofs",
      "thesis_private.paid_settlement_terms",
      "thesis_private.settlement_jobs",
      "public.research_request_drafts",
    ]) {
      assert.ok(
        (await db.query("SELECT to_regclass($1) AS relation", [name])).rows[0].relation,
        name,
      );
    }
    assert.equal(
      (await db.query("SELECT to_regnamespace('cron') IS NULL AS absent")).rows[0].absent,
      true,
    );
    assert.ok(!plan.sql.includes("srjausujcfoyoxypgbaj"));
    assert.ok(!/cron\.schedule\s*\(/.test(plan.sql));
    assert.equal(
      (
        await db.query(
          "SELECT bool_and(relrowsecurity) protected FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r'",
        )
      ).rows[0].protected,
      true,
    );
    await db.exec("BEGIN;SET LOCAL ROLE anon");
    assert.equal((await db.query("SELECT count(*)::int n FROM public.theses")).rows[0].n, 0);
    await assert.rejects(
      () => db.query("SELECT * FROM thesis_private.paid_settlement_terms"),
      (e) => e.code === "42501",
    );
    await db.exec("ROLLBACK");
    await assert.rejects(() => apply(db), /application objects already exist/);
  } finally {
    await db.close();
  }
});

await test("bootstrap refuses existing application objects without altering them", async () => {
  const db = await platform();
  try {
    await db.exec(
      "CREATE TABLE public.keep_me(value text);INSERT INTO public.keep_me VALUES('preserved')",
    );
    await assert.rejects(() => apply(db), /application objects already exist/);
    assert.deepEqual((await db.query("SELECT * FROM public.keep_me")).rows, [
      { value: "preserved" },
    ]);
  } finally {
    await db.close();
  }
});

await test("bootstrap refuses a backend with registered accounts", async () => {
  const db = await platform();
  try {
    await db.exec("INSERT INTO auth.users(id) VALUES('11111111-1111-4111-8111-111111111111')");
    await assert.rejects(() => apply(db), /Auth accounts already exist/);
    assert.deepEqual(await tables(db), []);
    assert.equal((await db.query("SELECT count(*)::int n FROM auth.users")).rows[0].n, 1);
  } finally {
    await db.close();
  }
});

await test("ordinary API roles cannot run development setup", async () => {
  for (const role of ["anon", "authenticated"]) {
    const db = await platform();
    try {
      await db.exec(`SET ROLE ${role}`);
      await assert.rejects(
        () => apply(db),
        (e) => e.code === "42501",
      );
      await db.exec("RESET ROLE");
      assert.deepEqual(await tables(db), []);
    } finally {
      await db.close();
    }
  }
});

await test("a late failure rolls back the baseline and every upgrade together", async () => {
  const db = await platform();
  try {
    const failing = plan.sql.replace(
      /COMMIT;\s*$/,
      () => "DO $$ BEGIN RAISE EXCEPTION 'late failure'; END $$; COMMIT;",
    );
    await assert.rejects(() => apply(db, failing), /late failure/);
    assert.deepEqual(await tables(db), []);
    assert.equal(
      (await db.query("SELECT to_regnamespace('thesis_private') IS NULL absent")).rows[0].absent,
      true,
    );
  } finally {
    await db.close();
  }
});

await test("generation rejects migration tampering and unreviewed files", async () => {
  const directory = await mkdtemp(join(tmpdir(), "thesis-bootstrap-"));
  try {
    await mkdir(join(directory, "supabase"));
    await cp(
      new URL("../supabase/migrations", import.meta.url),
      join(directory, "supabase/migrations"),
      { recursive: true },
    );
    await cp(
      new URL("../supabase/bootstrap", import.meta.url),
      join(directory, "supabase/bootstrap"),
      { recursive: true },
    );
    const file = join(directory, "supabase/migrations", plan.applied[0].file);
    const original = await readFile(file, "utf8");
    await writeFile(file, original + "\nSELECT 'changed';\n");
    await assert.rejects(() => buildDevelopmentBootstrap(directory), /Migration changed/);
    await writeFile(file, original);
    await writeFile(
      join(directory, "supabase/migrations/99999999999999_unreviewed.sql"),
      "SELECT 1;",
    );
    await assert.rejects(() => buildDevelopmentBootstrap(directory), /Migration list changed/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

await test("SQL splitter retains dollar bodies, comments and quoted semicolons", () => {
  const statements = sqlStatements(
    "BEGIN; DO $fn$ BEGIN PERFORM 'COMMIT;'; END $fn$; /* ; */ SELECT ';'; COMMIT;",
  );
  assert.equal(statements.length, 4);
  assert.match(statements[1], /PERFORM 'COMMIT;'/);
});
