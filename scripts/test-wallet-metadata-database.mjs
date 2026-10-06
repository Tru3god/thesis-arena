import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
const db = new PGlite(),
  a = crypto.randomUUID(),
  b = crypto.randomUUID(),
  sa = crypto.randomUUID(),
  sb = crypto.randomUUID();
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
const record = (u, s, f, addr, id = null, p = "did:privy:user-a") =>
  service(() =>
    db.query("SELECT * FROM record_embedded_wallet_metadata($1,$2,$3,$4,$5,$6)", [
      u,
      s,
      p,
      id,
      f,
      addr,
    ]),
  );
try {
  await db.exec(
    `CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role BYPASSRLS;CREATE SCHEMA auth;CREATE TABLE auth.users(id uuid PRIMARY KEY);CREATE TABLE auth.sessions(id uuid PRIMARY KEY,user_id uuid REFERENCES auth.users(id),not_after timestamptz);CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT jsonb_build_object('session_id',current_setting('request.jwt.claim.session_id',true)) $$;CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;GRANT USAGE ON SCHEMA auth TO authenticated;GRANT EXECUTE ON FUNCTION auth.uid() TO authenticated;CREATE TABLE public.profiles(id uuid PRIMARY KEY,username text);CREATE TABLE public.theses(id uuid PRIMARY KEY,headline text);CREATE SCHEMA thesis_commerce;CREATE TABLE thesis_commerce.wallet_bindings(id uuid PRIMARY KEY,wallet text);`,
  );
  await db.query("INSERT INTO auth.users VALUES($1),($2)", [a, b]);
  await db.query("INSERT INTO auth.sessions VALUES($1,$2,null),($3,$4,null)", [sa, a, sb, b]);
  await db.query("INSERT INTO profiles VALUES($1,'existing_author')", [a]);
  await db.query("INSERT INTO theses VALUES($1,'Existing research')", [a]);
  await db.query("INSERT INTO thesis_commerce.wallet_bindings VALUES($1,'Historical binding')", [
    a,
  ]);
  const before = (await db.query("SELECT row_to_json(t) AS row FROM theses t")).rows;
  const file = (await readdir("supabase/migrations")).find((n) =>
    n.endsWith("_embedded_multichain_wallet_metadata.sql"),
  );
  await db.exec(await readFile("supabase/migrations/" + file, "utf8"));
  const verified = (await db.query(await readFile("supabase/verify_embedded_wallets.sql", "utf8")))
    .rows[0];
  for (const [key, value] of Object.entries(verified)) assert.equal(value, true, key);
  const address = "0x" + "a".repeat(40),
    sol = "11111111111111111111111111111112";
  const first = (await record(a, sa, "ethereum", address, "wallet-a")).rows[0];
  assert.deepEqual(
    (await record(a, sa, "ethereum", address, "wallet-a")).rows[0],
    first,
    "idempotent record/timestamps",
  );
  await record(a, sa, "solana", sol, "wallet-sol");
  assert.equal(
    (await as("authenticated", a, () => db.query("SELECT * FROM user_embedded_wallets"))).rows
      .length,
    2,
  );
  assert.equal(
    (await as("authenticated", b, () => db.query("SELECT * FROM user_embedded_wallets"))).rows
      .length,
    0,
  );
  await assert.rejects(
    as("anon", null, () => db.query("SELECT * FROM user_embedded_wallets")),
    /permission denied/,
  );
  for (const statement of [
    "INSERT INTO user_embedded_wallets(user_id,privy_user_id,chain_type,address,supported_networks) VALUES($1,'attacker','solana','11111111111111111111111111111113',ARRAY['solana'])",
    "UPDATE user_embedded_wallets SET user_id=$1",
    "DELETE FROM user_embedded_wallets WHERE user_id=$1",
  ])
    await assert.rejects(
      as("authenticated", a, () => db.query(statement, [a])),
      /permission denied/,
    );
  await assert.rejects(
    as("authenticated", a, () =>
      db.query("SELECT * FROM record_embedded_wallet_metadata($1,$2,'forged',null,'solana',$3)", [
        a,
        sa,
        sol,
      ]),
    ),
    /permission denied/,
  );
  await assert.rejects(record(a, sb, "ethereum", address, "wallet-a"), /Active session/);
  await assert.rejects(
    record(a, sa, "ethereum", "0x" + "b".repeat(40), "wallet-a"),
    /cannot be replaced/,
  );
  await assert.rejects(
    record(a, sa, "ethereum", address, "wallet-a", "did:privy:other"),
    /cannot be replaced/,
  );
  await assert.rejects(
    record(b, sb, "ethereum", address, "wallet-b", "did:privy:b"),
    /unique constraint/,
  );
  await as("authenticated", a, async () => {
    await db.query("SELECT set_config('request.jwt.claim.session_id',$1,true)", [sa]);
    assert.equal((await db.query("SELECT * FROM read_embedded_wallet_metadata()")).rows.length, 2);
  });
  await assert.rejects(
    as("authenticated", b, async () => {
      await db.query("SELECT set_config('request.jwt.claim.session_id',$1,true)", [sa]);
      await db.query("SELECT * FROM read_embedded_wallet_metadata()");
    }),
    /Active session/,
  );
  await db.query("UPDATE auth.sessions SET not_after=now()-interval '1 minute' WHERE id=$1", [sa]);
  await assert.rejects(record(a, sa, "solana", sol, "wallet-sol"), /Active session/);
  assert.deepEqual((await db.query("SELECT row_to_json(t) AS row FROM theses t")).rows, before);
  assert.equal(
    (await db.query("SELECT wallet FROM thesis_commerce.wallet_bindings")).rows[0].wallet,
    "Historical binding",
  );
  const columns = (
    await db.query(
      "SELECT column_name FROM information_schema.columns WHERE table_name='user_embedded_wallets'",
    )
  ).rows.map((r) => r.column_name);
  assert.deepEqual(
    columns.sort(),
    [
      "id",
      "user_id",
      "privy_user_id",
      "wallet_id",
      "chain_type",
      "address",
      "supported_networks",
      "status",
      "created_at",
      "updated_at",
    ].sort(),
  );
  assert(
    !(
      await db.query(
        "SELECT has_table_privilege('authenticated','user_embedded_wallets','TRUNCATE') AS allowed",
      )
    ).rows[0].allowed,
  );
  console.log(
    "Wallet metadata SQL: existing data preserved; verified-session writes, idempotency, immutable ownership, uniqueness, private RLS and metadata-only schema passed.",
  );
} finally {
  await db.close();
}
