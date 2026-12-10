import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
const migration = await readFile(
  new URL(
    "../supabase/migrations/20261210150843_thesis_archive_metadata.sql",
    import.meta.url,
  ),
  "utf8",
);
await test("archive metadata preserves records and excludes their statistics", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
 CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
 CREATE SCHEMA auth; CREATE SCHEMA thesis_private; CREATE SCHEMA thesis_analytics;
 CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT null::uuid $$;
 CREATE TABLE public.theses(id uuid PRIMARY KEY,author_id uuid,slug text,headline text,created_at timestamptz DEFAULT now(),expires_at timestamptz,resolved_at timestamptz,prediction_outcome text,resolution_verified_at timestamptz,resolution_source text,target_price numeric,invalidation text,resolution_accuracy_eligible boolean,access_type text,resolution_method text,is_demo boolean DEFAULT false,status text);
 CREATE TABLE public.thesis_updates(id uuid,thesis_id uuid,author_id uuid,created_at timestamptz);
 CREATE TABLE public.saved_theses(id uuid,thesis_id uuid,user_id uuid,created_at timestamptz);
 CREATE TABLE public.thesis_views(thesis_id uuid);
 CREATE TABLE public.thesis_votes(thesis_id uuid,side text);
 GRANT SELECT,INSERT,UPDATE ON public.theses TO anon,authenticated,service_role;
 `);
    const author = "11111111-1111-4111-8111-111111111111";
    const archived = "22222222-2222-4222-8222-222222222222";
    const keep = "33333333-3333-4333-8333-333333333333";
    for (const id of [archived, keep])
      await db.query(
        `INSERT INTO public.theses(id,author_id,slug,headline,expires_at,resolved_at,prediction_outcome,resolution_verified_at,resolution_source,target_price,invalidation,resolution_accuracy_eligible,access_type,status) VALUES($1::uuid,$2,$1::text,'Preserved original test',now()+interval '1 day',now(),'correct',now(),'https://example.com/evidence',100,'Original invalidation',true,'free','resolved')`,
        [id, author],
      );
    const original = (
      await db.query(
        "SELECT to_jsonb(t) AS row FROM public.theses t WHERE id=$1",
        [archived],
      )
    ).rows[0].row;
    await db.exec(migration);
    assert.equal(
      Number(
        (
          await db.query("SELECT * FROM public.thesis_profile_stats($1)", [
            author,
          ])
        ).rows[0].eligible,
      ),
      2,
    );
    await db.query(
      "UPDATE public.theses SET archived_at=now(),archive_reason='Owner confirmed test' WHERE id=$1",
      [archived],
    );
    const actual = (
      await db.query(
        "SELECT to_jsonb(t)-'archived_at'-'archive_reason' AS row FROM public.theses t WHERE id=$1",
        [archived],
      )
    ).rows[0].row;
    assert.deepEqual(actual, original);
    const stats = (
      await db.query("SELECT * FROM public.thesis_profile_stats($1)", [author])
    ).rows[0];
    assert.equal(Number(stats.published), 1);
    assert.equal(Number(stats.eligible), 1);
    assert.equal(Number(stats.correct), 1);
    assert.equal(
      (await db.query("SELECT * FROM public.research_activity($1)", [author]))
        .rows.length,
      1,
    );
    assert.equal(
      (await db.query("SELECT id FROM public.theses WHERE archived_at IS NULL"))
        .rows[0].id,
      keep,
    );
    for (const role of ["anon", "authenticated"]) {
      await db.exec("BEGIN; SET LOCAL ROLE " + role);
      await assert.rejects(
        () =>
          db.query(
            "UPDATE public.theses SET archived_at=NULL,archive_reason=NULL WHERE id=$1",
            [archived],
          ),
        (e) => e.code === "42501",
      );
      await db.exec("ROLLBACK");
    }
    await db.exec("BEGIN; SET LOCAL ROLE service_role");
    await db.query(
      "UPDATE public.theses SET archived_at=NULL,archive_reason=NULL WHERE id=$1",
      [archived],
    );
    await db.exec("ROLLBACK");
    assert.equal(
      (await db.query("SELECT id FROM public.theses WHERE id=$1", [archived]))
        .rows.length,
      1,
    );
  } finally {
    await db.close();
  }
});
