import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
const db = new PGlite(),
  payer = crypto.randomUUID(),
  creator = crypto.randomUUID(),
  other = crypto.randomUUID(),
  session = crypto.randomUUID(),
  thesis = crypto.randomUUID();
const signature = "1".repeat(64);
async function as(role, user, fn) {
  await db.exec("BEGIN");
  try {
    await db.exec(`SET LOCAL ROLE ${role}`);
    await db.query("SELECT set_config('request.jwt.claim.sub',$1,true)", [user ?? ""]);
    const r = await fn();
    await db.exec("COMMIT");
    return r;
  } catch (e) {
    await db.exec("ROLLBACK");
    throw e;
  }
}
const service = (fn) => as("service_role", null, fn);
const insert = (id, changes = {}) =>
  service(() =>
    db.query(
      `INSERT INTO thesis_tips(id,thesis_id,payer_id,creator_id,session_id,creator_handle,payer_address,creator_address,treasury_address,gross_atomic,creator_atomic,platform_atomic,quote,message_digest,expires_at) VALUES($1,$2,$3,$4,$5,'publisher','payer-wallet','creator-wallet','treasury-wallet',$6,$7,$8,'{}',$9,now()+interval '1 minute') RETURNING id`,
      [
        id,
        thesis,
        payer,
        changes.creator ?? creator,
        changes.session ?? session,
        changes.gross ?? 1000000,
        changes.creatorAmount ?? 900000,
        changes.fee ?? 100000,
        "a".repeat(64),
      ],
    ),
  );
try {
  await db.exec(
    `CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role BYPASSRLS;CREATE SCHEMA auth;CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;GRANT USAGE ON SCHEMA auth TO authenticated;CREATE TABLE auth.sessions(id uuid PRIMARY KEY,user_id uuid,not_after timestamptz);CREATE TABLE public.profiles(id uuid PRIMARY KEY);CREATE TABLE public.theses(id uuid PRIMARY KEY,author_id uuid,status text,is_demo boolean);CREATE TABLE public.user_embedded_wallets(user_id uuid,chain_type text,address text,status text);CREATE TABLE public.historical_payments(id integer PRIMARY KEY,amount integer);INSERT INTO historical_payments VALUES(1,99);`,
  );
  await db.query("INSERT INTO profiles VALUES($1),($2),($3)", [payer, creator, other]);
  await db.query("INSERT INTO auth.sessions VALUES($1,$2,null)", [session, payer]);
  await db.query("INSERT INTO theses VALUES($1,$2,'published',false)", [thesis, creator]);
  await db.query(
    "INSERT INTO user_embedded_wallets VALUES($1,'solana','payer-wallet','ready'),($2,'solana','creator-wallet','ready')",
    [payer, creator],
  );
  const file = (await readdir("supabase/migrations")).find((n) =>
    n.endsWith("_thesis_usdc_tips.sql"),
  );
  await db.exec(await readFile("supabase/migrations/" + file, "utf8"));
  assert.equal((await db.query("SELECT amount FROM historical_payments")).rows[0].amount, 99);
  const id = crypto.randomUUID();
  await insert(id);
  const profileMigration = (await readdir("supabase/migrations")).find((n) =>
    n.endsWith("_profile_tips_dashboard.sql"),
  );
  await db.exec(await readFile("supabase/migrations/" + profileMigration, "utf8"));
  assert.equal(
    (await db.query("SELECT count(*)::int n FROM thesis_tips WHERE id=$1", [id])).rows[0].n,
    1,
  );
  const profileTip = crypto.randomUUID();
  await service(() =>
    db.query(
      `INSERT INTO thesis_tips(id,thesis_id,payer_id,creator_id,session_id,creator_handle,payer_address,creator_address,treasury_address,gross_atomic,creator_atomic,platform_atomic,quote,message_digest,expires_at) VALUES($1,NULL,$2,$3,$4,'publisher','payer-wallet','creator-wallet','treasury-wallet',2000000,1800000,200000,'{}',$5,now()+interval '1 minute')`,
      [profileTip, payer, creator, session, "a".repeat(64)],
    ),
  );
  await service(() =>
    db.query("UPDATE thesis_tips SET status='submitted',signature=$2 WHERE id=$1", [
      profileTip,
      "3".repeat(64),
    ]),
  );
  await service(() =>
    db.query(
      "UPDATE thesis_tips SET status='confirmed',verified_at=now(),finalized_slot=124 WHERE id=$1",
      [profileTip],
    ),
  );
  const dashboard = (user, direction = "received", page = 0) =>
    as("authenticated", user, () =>
      db.query("SELECT public.my_tip_dashboard($1,$2) result", [direction, page]),
    ).then((r) => r.rows[0].result);
  assert.equal((await dashboard(creator)).earned_atomic, "1800000");
  assert.equal((await dashboard(creator)).rows[0].thesis_id, null);
  assert.equal((await dashboard(payer, "sent")).sent_atomic, "2000000");
  assert.equal((await dashboard(other)).earned_atomic, "0");
  assert.equal((await dashboard(other)).rows.length, 0);
  await assert.rejects(
    as("anon", null, () => db.query("SELECT public.my_tip_dashboard()")),
    /permission denied/,
  );
  await assert.rejects(
    as("authenticated", null, () => db.query("SELECT public.my_tip_dashboard()")),
    /Sign in/,
  );
  await assert.rejects(dashboard(payer, "invalid"), /Invalid tips/);
  await assert.rejects(
    service(() =>
      db.query("UPDATE thesis_tips SET thesis_id=$2 WHERE id=$1", [profileTip, thesis]),
    ),
    /immutable/,
  );

  await assert.rejects(insert(crypto.randomUUID(), { creator: other }), /Published thesis author/);
  await assert.rejects(
    insert(crypto.randomUUID(), { session: crypto.randomUUID() }),
    /Active payer session/,
  );
  await assert.rejects(insert(crypto.randomUUID(), { fee: 1 }), /check constraint/);
  await assert.rejects(
    as("authenticated", payer, () => db.query("UPDATE thesis_tips SET status='confirmed'")),
    /permission denied/,
  );
  await assert.rejects(
    as("authenticated", payer, () =>
      db.query("INSERT INTO thesis_tips(id) VALUES($1)", [crypto.randomUUID()]),
    ),
    /permission denied/,
  );
  await assert.rejects(
    as("anon", null, () => db.query("SELECT id FROM thesis_tips")),
    /permission denied/,
  );
  for (const uid of [payer, creator, other])
    assert.equal(
      (await as("authenticated", uid, () => db.query("SELECT id FROM thesis_tips"))).rows.length,
      uid === other ? 0 : 2,
    );
  await assert.rejects(
    as("authenticated", payer, () => db.query("SELECT quote,message_digest FROM thesis_tips")),
    /permission denied/,
  );
  await assert.rejects(
    service(() => db.query("UPDATE thesis_tips SET creator_atomic=1 WHERE id=$1", [id])),
    /immutable/,
  );
  await service(() =>
    db.query("UPDATE thesis_tips SET signature=$2,status='submitted' WHERE id=$1", [id, signature]),
  );
  await assert.rejects(
    service(() =>
      db.query("UPDATE thesis_tips SET signature=$2 WHERE id=$1", [id, "2".repeat(64)]),
    ),
    /cannot be replaced/,
  );
  await assert.rejects(
    service(() =>
      db.query("UPDATE thesis_tips SET status='confirmed',verified_at=now() WHERE id=$1", [id]),
    ),
    /check constraint/,
  );
  await service(() =>
    db.query(
      "UPDATE thesis_tips SET status='confirmed',verified_at=now(),finalized_slot=123 WHERE id=$1",
      [id],
    ),
  );
  await assert.rejects(
    service(() => db.query("UPDATE thesis_tips SET status='submitted' WHERE id=$1", [id])),
    /immutable/,
  );
  await assert.rejects(
    service(() => db.query("DELETE FROM thesis_tips WHERE id=$1", [id])),
    /permission denied/,
  );
  const next = crypto.randomUUID();
  await insert(next);
  await assert.rejects(
    service(() =>
      db.query("UPDATE thesis_tips SET signature=$2,status='submitted' WHERE id=$1", [
        next,
        signature,
      ]),
    ),
    /unique constraint/,
  );
  for (let i = 0; i < 2; i++) await insert(crypto.randomUUID());
  await assert.rejects(insert(crypto.randomUUID()), /Wait before preparing/);
  const verified = (await db.query(await readFile("supabase/verify_thesis_tips.sql", "utf8")))
    .rows[0];
  for (const [k, v] of Object.entries(verified)) assert.equal(v, true, k);
  assert.equal((await dashboard(creator)).earned_atomic, "2700000");
  assert.equal((await dashboard(payer, "sent")).sent_count, 2);
  assert.equal((await dashboard(payer, "sent", 1)).rows.length, 0);
  const profileVerified = (
    await db.query(await readFile("supabase/verify_profile_tips.sql", "utf8"))
  ).rows[0];
  for (const [key, value] of Object.entries(profileVerified)) assert.equal(value, true, key);
  console.log(
    "Tip database: participant RLS, server-only writes, exact split, active sessions, immutable receipts, replay protection, rate limit and existing records verified.",
  );
} finally {
  await db.close();
}
