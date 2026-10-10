// @vitest-environment node
import type { CreatorEarnings } from "./dashboard";
import { PGlite } from "@electric-sql/pglite";
import { readFile, readdir } from "node:fs/promises";
import { beforeAll, afterAll, expect, it } from "vitest";
let db: PGlite;
const owner = crypto.randomUUID(),
  other = crypto.randomUUID();
beforeAll(async () => {
  db = new PGlite();
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA auth; CREATE SCHEMA thesis_commerce;
 CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
 GRANT USAGE ON SCHEMA auth,thesis_commerce TO authenticated; GRANT EXECUTE ON FUNCTION auth.uid() TO authenticated;
 CREATE TABLE public.thesis_tips(id uuid,creator_id uuid,creator_atomic bigint,signature text,verified_at timestamptz,thesis_id uuid,status text);
 CREATE TABLE public.research_payments(id uuid,creator_id uuid,kind text,creator_atomic bigint,signature text,verified_at timestamptz,version_id uuid,status text);
 CREATE TABLE public.research_versions(id uuid,thesis_id uuid);
 CREATE TABLE thesis_commerce.creator_subscriptions(id uuid,creator_id uuid);
 CREATE TABLE thesis_commerce.subscription_renewal_agreements(id uuid,subscription_id uuid,amount_atomic bigint);
 CREATE TABLE thesis_commerce.subscription_renewal_attempts(id uuid,agreement_id uuid,signature text,updated_at timestamptz,status text);
 ALTER TABLE public.thesis_tips ENABLE ROW LEVEL SECURITY;
 REVOKE ALL ON ALL TABLES IN SCHEMA public,thesis_commerce FROM PUBLIC,authenticated,anon,service_role;`);
  const file = (await readdir("supabase/migrations")).find((n) =>
    n.endsWith("_creator_net_earnings.sql"),
  )!;
  await db.exec(await readFile("supabase/migrations/" + file, "utf8"));
  for (const [creator, net, status] of [
    [owner, 900000, "confirmed"],
    [other, 99000000, "confirmed"],
    [owner, 88800000, "failed"],
    [owner, 77700000, "quoted"],
  ] as const)
    await db.query("INSERT INTO thesis_tips VALUES(gen_random_uuid(),$1,$2,'tip',now(),NULL,$3)", [
      creator,
      net,
      status,
    ]);
  await db.query(
    "INSERT INTO research_payments VALUES(gen_random_uuid(),$1,'premium',1800000,'premium',now(),NULL,'confirmed'),(gen_random_uuid(),$1,'subscription',2700000,'first-month',now(),NULL,'confirmed')",
    [owner],
  );
  const sub = crypto.randomUUID(),
    agreement = crypto.randomUUID();
  await db.query("INSERT INTO thesis_commerce.creator_subscriptions VALUES($1,$2)", [sub, owner]);
  await db.query(
    "INSERT INTO thesis_commerce.subscription_renewal_agreements VALUES($1,$2,4000000)",
    [agreement, sub],
  );
  await db.query(
    "INSERT INTO thesis_commerce.subscription_renewal_attempts VALUES(gen_random_uuid(),$1,'renewal',now(),'confirmed'),(gen_random_uuid(),$1,'uncertain',now(),'uncertain')",
    [agreement],
  );
});
afterAll(async () => {
  await db.close();
});
async function read(user: string, source = "all", page = 0) {
  await db.exec("BEGIN; SET LOCAL ROLE authenticated;");
  try {
    await db.query("SELECT set_config('request.jwt.claim.sub',$1,true)", [user]);
    const r = await db.query<{ value: CreatorEarnings }>(
      "SELECT public.my_creator_earnings($1,$2) value",
      [source, page],
    );
    return r.rows[0]!.value;
  } finally {
    await db.exec("ROLLBACK");
  }
}
it("sums only owner confirmed net receipts including initial subscription and renewal once", async () => {
  const r = await read(owner);
  expect(r.total_atomic).toBe("9000000");
  expect(r.tips_atomic).toBe("900000");
  expect(r.premium_atomic).toBe("1800000");
  expect(r.subscriptions_atomic).toBe("6300000");
  expect(r.count).toBe(4);
  expect(r.rows).toHaveLength(4);
  expect(JSON.stringify(r)).not.toMatch(/gross|platform|payer|wallet|provider/);
});
it("filters and paginates history without altering all-source totals", async () => {
  const r = await read(owner, "subscriptions");
  expect(r.rows).toHaveLength(2);
  expect(r.total_atomic).toBe("9000000");
  expect((await read(owner, "all", 1)).rows).toEqual([]);
});
it("never returns another creator earnings and rejects missing identity or invalid filters", async () => {
  expect((await read(other)).total_atomic).toBe("99000000");
  await expect(read("")).rejects.toThrow();
  await expect(read(owner, "invalid")).rejects.toThrow();
  await expect(read(owner, "all", -1)).rejects.toThrow();
});
it("denies anonymous and service-role execution and direct authenticated ledger reads", async () => {
  for (const role of ["anon", "service_role", "authenticated"]) {
    await db.exec(`BEGIN; SET LOCAL ROLE ${role};`);
    try {
      const q =
        role === "authenticated"
          ? "SELECT * FROM thesis_commerce.subscription_renewal_attempts"
          : "SELECT public.my_creator_earnings()";
      await expect(db.query(q)).rejects.toThrow(/permission denied/);
    } finally {
      await db.exec("ROLLBACK");
    }
  }
});
