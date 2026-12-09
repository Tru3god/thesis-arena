import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
const db = new PGlite();
const user = "11111111-1111-4111-8111-111111111111";
const session = "22222222-2222-4222-8222-222222222222";
async function as(role, sql, params = []) {
  await db.exec("BEGIN");
  try {
    await db.exec(`SET LOCAL ROLE ${role}`);
    await db.query(
      "SELECT set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claim.session_id',$2,true)",
      [user, session],
    );
    return await db.query(sql, params);
  } finally {
    await db.exec("ROLLBACK");
  }
}
try {
  await db.exec(await readFile("supabase/tests/fixtures/stage-b.sql", "utf8"));
  await db.exec(
    `CREATE ROLE service_role BYPASSRLS; CREATE TABLE auth.sessions(id uuid PRIMARY KEY,user_id uuid,not_after timestamptz); CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT jsonb_build_object('session_id',current_setting('request.jwt.claim.session_id',true)) $$;`,
  );
  await db.exec(
    `CREATE SCHEMA storage; CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]); CREATE TABLE storage.objects(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),bucket_id text REFERENCES storage.buckets(id),name text,owner_id text); CREATE FUNCTION storage.foldername(text) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$ SELECT (string_to_array($1,'/'))[1:array_length(string_to_array($1,'/'),1)-1] $$; ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY; GRANT USAGE ON SCHEMA storage TO anon,authenticated; GRANT ALL ON storage.objects TO anon,authenticated;`,
  );
  const files = await readdir("supabase/migrations");
  for (const suffix of [
    "_complete_thesis_architecture.sql",
    "_public_profiles.sql",
    "_prediction_resolution.sql",
    "_restrict_resolution_function_grants.sql",
    "_token_tracking.sql",
    "_unified_markets.sql",
    "_automatic_settlement.sql",
    "_embedded_multichain_wallet_metadata.sql",
    "_thesis_usdc_tips.sql",
  ]) {
    const name = files.find((n) => n.endsWith(suffix));
    await db.exec(await readFile("supabase/migrations/" + name, "utf8"));
  }
  await db.query("INSERT INTO auth.users(id) VALUES($1)", [user]);
  await db.query("INSERT INTO auth.sessions VALUES($1,$2,null)", [session, user]);
  await db.query(
    "SELECT public.record_embedded_wallet_metadata($1,$2,'did:privy:fixture',null,'solana','11111111111111111111111111111112')",
    [user, session],
  );
  // Reproduce the restored project's broad public-schema grants.
  await db.exec(
    "GRANT ALL ON ALL TABLES IN SCHEMA public TO anon,authenticated,service_role; GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO anon,authenticated,service_role;",
  );
  assert.equal(
    (
      await db.query(
        "SELECT has_function_privilege('anon','public.thesis_claim_settlements()','execute') AS allowed",
      )
    ).rows[0].allowed,
    true,
  );
  const snapshot = async () =>
    (
      await db.query(
        `SELECT (SELECT jsonb_agg(to_jsonb(t)) FROM public.user_embedded_wallets t) AS wallets,(SELECT jsonb_agg(to_jsonb(t)) FROM public.profiles t) AS profiles,(SELECT jsonb_agg(to_jsonb(t)) FROM public.theses t) AS theses,(SELECT md5(string_agg(pg_get_functiondef(p.oid),'' ORDER BY p.oid)) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('public','thesis_private')) AS bodies`,
      )
    ).rows;
  const before = await snapshot();
  const repair = await readFile(
    "supabase/migrations/20261204150351_restore_live_backend_permissions.sql",
    "utf8",
  );
  await db.exec(repair);
  await db.exec(repair); // Repeatable on an already-correct project.
  assert.deepEqual(await snapshot(), before);
  for (const role of ["anon", "authenticated"]) {
    await assert.rejects(as(role, "SELECT public.thesis_claim_settlements()"), /permission denied/);
    await assert.rejects(
      as(role, "SELECT public.thesis_record_settlement($1,$2,'{}')", [user, session]),
      /permission denied/,
    );
    await assert.rejects(
      as(
        role,
        "SELECT public.record_embedded_wallet_metadata($1,$2,'forged',null,'solana','11111111111111111111111111111113')",
        [user, session],
      ),
      /permission denied/,
    );
    await assert.rejects(as(role, "TRUNCATE public.profiles CASCADE"), /permission denied/);
    await as(role, "SELECT public.thesis_vote_counts($1),public.thesis_settlement_status($1)", [
      user,
    ]);
  }
  await assert.rejects(
    as("anon", "SELECT public.read_embedded_wallet_metadata()"),
    /permission denied/,
  );
  assert.equal(
    (await as("authenticated", "SELECT * FROM public.read_embedded_wallet_metadata()")).rows.length,
    1,
  );
  await as(
    "authenticated",
    "INSERT INTO public.theses(author_id,asset,ticker,position,headline,reasoning,conviction,horizon,target,invalidation,expires_at) VALUES($1,'Bitcoin','BTC','Bullish','A new publication after restore',repeat('r',60),7,'1 month','100',repeat('i',20),now()+interval '1 month')",
    [user],
  );
  await as("service_role", "SELECT public.thesis_claim_settlements()");
  await assert.rejects(
    as("authenticated", "SELECT session_id FROM public.thesis_tips"),
    /permission denied/,
  );
  await as("authenticated", "SELECT id,status FROM public.thesis_tips");
  console.log(
    "Restored backend permissions: escalation blocked; authenticated wallet reads, publication triggers, public reads and service settlements preserved; records/function bodies unchanged.",
  );
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await db.close();
}
