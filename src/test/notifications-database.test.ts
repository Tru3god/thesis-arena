// @vitest-environment node
import { PGlite } from "@electric-sql/pglite";
import { readFile, readdir } from "node:fs/promises";
import { beforeAll, afterAll, expect, it } from "vitest";
import type { NotificationsResult } from "@/lib/notifications";
let db: PGlite;
const creator = crypto.randomUUID(),
  buyer = crypto.randomUUID(),
  expired = crypto.randomUUID(),
  cancelled = crypto.randomUUID();
const subscription = crypto.randomUUID(),
  agreement = crypto.randomUUID(),
  version = crypto.randomUUID();
beforeAll(async () => {
  db = new PGlite();
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA auth; CREATE SCHEMA thesis_commerce;
 CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
 GRANT USAGE ON SCHEMA auth,thesis_commerce TO authenticated; GRANT EXECUTE ON FUNCTION auth.uid() TO authenticated;
 CREATE TABLE public.profiles(id uuid PRIMARY KEY,username text); GRANT SELECT ON public.profiles TO authenticated;
 CREATE TABLE public.theses(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),author_id uuid,is_demo boolean,status text,headline text);
 CREATE TABLE public.research_versions(id uuid PRIMARY KEY,thesis_id uuid);
 CREATE TABLE public.thesis_tips(id uuid PRIMARY KEY,status text,payer_id uuid,creator_id uuid,creator_handle text,thesis_id uuid,creator_atomic bigint);
 CREATE TABLE public.research_payments(id uuid PRIMARY KEY,status text,payer_id uuid,creator_id uuid,kind text,version_id uuid,subscription_id uuid,creator_atomic bigint);
 CREATE TABLE thesis_commerce.creator_subscriptions(id uuid PRIMARY KEY,creator_id uuid,subscriber_id uuid,status text);
 CREATE TABLE thesis_commerce.subscription_periods(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),subscription_id uuid,period_start timestamptz,period_end timestamptz);
 CREATE TABLE thesis_commerce.subscription_renewal_agreements(id uuid PRIMARY KEY,subscription_id uuid,amount_atomic bigint);
 CREATE TABLE thesis_commerce.subscription_renewal_attempts(id uuid PRIMARY KEY,agreement_id uuid,status text,last_error text);`);
  const migration = (await readdir("supabase/migrations")).find((n) =>
    n.endsWith("_in_app_notifications.sql"),
  )!;
  await db.exec(await readFile("supabase/migrations/" + migration, "utf8"));
  for (const [id, name] of [
    [creator, "creator"],
    [buyer, "buyer"],
    [expired, "expired"],
    [cancelled, "cancelled"],
  ])
    await db.query("INSERT INTO profiles VALUES($1,$2)", [id, name]);
  for (const [id, subscriber, status] of [
    [subscription, buyer, "active"],
    [crypto.randomUUID(), expired, "active"],
    [crypto.randomUUID(), cancelled, "cancelled"],
  ]) {
    await db.query("INSERT INTO thesis_commerce.creator_subscriptions VALUES($1,$2,$3,$4)", [
      id,
      creator,
      subscriber,
      status,
    ]);
    await db.query(
      "INSERT INTO thesis_commerce.subscription_periods(subscription_id,period_start,period_end) VALUES($1,now()-interval '1 month',now()+$2::interval)",
      [id, subscriber === expired ? "-1 day" : "1 day"],
    );
  }
  await db.query(
    "INSERT INTO thesis_commerce.subscription_renewal_agreements VALUES($1,$2,1000000)",
    [agreement, subscription],
  );
});
afterAll(async () => {
  await db.close();
});
async function isolated(work: () => Promise<void>) {
  await db.exec("BEGIN");
  try {
    await work();
  } finally {
    await db.exec("ROLLBACK");
  }
}
async function read(user: string, unread = false, page = 0) {
  await db.query("SELECT set_config('request.jwt.claim.sub',$1,true)", [user]);
  await db.exec("SET LOCAL ROLE authenticated");
  try {
    const r = await db.query<{ value: NotificationsResult }>(
      "SELECT public.my_notifications($1,$2) value",
      [unread, page],
    );
    return r.rows[0]!.value;
  } finally {
    await db.exec("RESET ROLE");
  }
}
it("creates net-only tip notifications only after confirmation, with idempotent replay", async () =>
  isolated(async () => {
    const id = crypto.randomUUID();
    await db.query("INSERT INTO thesis_tips VALUES($1,'quoted',$2,$3,'creator',NULL,900000)", [
      id,
      buyer,
      creator,
    ]);
    expect((await read(creator)).unread_count).toBe(0);
    await db.query("UPDATE thesis_tips SET status='confirmed' WHERE id=$1", [id]);
    await db.query("UPDATE thesis_tips SET status='confirmed' WHERE id=$1", [id]);
    const r = await read(creator);
    expect(r.unread_count).toBe(1);
    expect(r.rows[0]).toMatchObject({
      kind: "tip_received",
      net_atomic: "900000",
      actor_username: "buyer",
    });
    expect((await read(buyer)).rows[0]).toMatchObject({ kind: "tip_sent", net_atomic: null });
    expect((await read(expired)).rows).toEqual([]);
    expect(JSON.stringify(r)).not.toMatch(/gross|platform|wallet|signature|event_key|recipient_id/);
  }));
it("creates purchase and membership confirmations, with no invented membership after cancellation", async () =>
  isolated(async () => {
    await db.query("INSERT INTO theses VALUES($1,$2,false,'published','Public headline')", [
      version,
      creator,
    ]);
    await db.query("INSERT INTO research_versions VALUES($1,$1)", [version]);
    const premium = crypto.randomUUID(),
      membership = crypto.randomUUID();
    await db.query(
      "INSERT INTO research_payments VALUES($1,'quoted',$2,$3,'premium',$4,NULL,1800000),($5,'quoted',$2,$3,'subscription',NULL,$6,900000)",
      [premium, buyer, creator, version, membership, subscription],
    );
    await db.query("UPDATE research_payments SET status='confirmed' WHERE id=$1", [premium]);
    await db.query(
      "UPDATE thesis_commerce.creator_subscriptions SET status='cancelled' WHERE id=$1",
      [subscription],
    );
    await db.query("UPDATE research_payments SET status='confirmed' WHERE id=$1", [membership]);
    const rows = (await read(creator)).rows;
    expect(rows.map((n) => n.kind).sort()).toEqual(["premium_earned", "subscription_earned"]);
    expect(rows.find((n) => n.kind === "premium_earned")).toMatchObject({
      thesis_id: version,
      net_atomic: "1800000",
    });
    expect((await read(buyer)).rows.some((n) => n.kind === "purchase_confirmed")).toBe(true);
  }));
it("deduplicates renewal attention and preserves confirmed net receipt alerts", async () =>
  isolated(async () => {
    const id = crypto.randomUUID();
    await db.query(
      "INSERT INTO thesis_commerce.subscription_renewal_attempts VALUES($1,$2,'reserved',NULL)",
      [id, agreement],
    );
    await db.query(
      "UPDATE thesis_commerce.subscription_renewal_attempts SET last_error='preflight_unavailable' WHERE id=$1",
      [id],
    );
    await db.query(
      "UPDATE thesis_commerce.subscription_renewal_attempts SET last_error='submission_uncertain' WHERE id=$1",
      [id],
    );
    expect((await read(buyer)).rows.filter((n) => n.kind === "renewal_attention")).toHaveLength(1);
    await db.query(
      "UPDATE thesis_commerce.subscription_renewal_attempts SET status='confirmed',last_error=NULL WHERE id=$1",
      [id],
    );
    expect((await read(creator)).rows[0]).toMatchObject({
      kind: "renewal_earned",
      net_atomic: "900000",
    });
    expect((await read(buyer)).rows.some((n) => n.kind === "renewal_confirmed")).toBe(true);
    expect((await read(buyer, true)).rows.some((n) => n.kind === "renewal_attention")).toBe(false);
  }));
it("notifies only current active subscribers and skips demos and duplicate publication", async () =>
  isolated(async () => {
    const id = crypto.randomUUID();
    await db.query("INSERT INTO theses VALUES($1,$2,false,'published','Public title')", [
      id,
      creator,
    ]);
    await db.query("UPDATE theses SET status='published' WHERE id=$1", [id]);
    await db.query("INSERT INTO theses VALUES(gen_random_uuid(),$1,true,'published','Demo')", [
      creator,
    ]);
    expect((await read(buyer)).rows).toHaveLength(1);
    expect((await read(expired)).rows).toEqual([]);
    expect((await read(cancelled)).rows).toEqual([]);
    expect((await read(creator)).rows).toEqual([]);
  }));
it("uses owner RLS, immutable content and server-generated read timestamps", async () =>
  isolated(async () => {
    const id = crypto.randomUUID(),
      foreign = crypto.randomUUID();
    await db.query(
      "INSERT INTO user_notifications(id,recipient_id,event_key,kind) VALUES($1,$2,'one','tip_sent'),($3,$4,'two','tip_sent')",
      [id, buyer, foreign, creator],
    );
    await read(buyer);
    await db.exec("SET LOCAL ROLE authenticated");
    const marked = await db.query<{ n: number }>(
      "SELECT public.mark_notifications_read(ARRAY[$1,$2]::uuid[]) n",
      [id, foreign],
    );
    expect(marked.rows[0]!.n).toBe(1);
    await db.exec("RESET ROLE");
    expect((await read(buyer, true)).rows).toEqual([]);
    expect((await read(creator)).unread_count).toBe(1);
    const r = await db.query<{ read_at: Date }>(
      "SELECT read_at FROM user_notifications WHERE id=$1",
      [id],
    );
    expect(r.rows[0]!.read_at).not.toBeNull();
    await db.exec("SAVEPOINT invalid");
    await expect(
      db.query("UPDATE user_notifications SET read_at=NULL WHERE id=$1", [id]),
    ).rejects.toThrow(/cannot be reset/);
    await db.exec("ROLLBACK TO SAVEPOINT invalid");
    await db.exec("SET LOCAL ROLE authenticated; SAVEPOINT forbidden");
    await expect(
      db.query("UPDATE user_notifications SET recipient_id=$1 WHERE id=$2", [creator, id]),
    ).rejects.toThrow(/permission denied/);
    await db.exec("ROLLBACK TO SAVEPOINT forbidden; RESET ROLE");
  }));
it("denies anonymous/backend writes and validates bounded RPC inputs", async () =>
  isolated(async () => {
    for (const role of ["anon", "service_role"]) {
      await db.exec(`SET LOCAL ROLE ${role}; SAVEPOINT denied`);
      await expect(db.query("SELECT public.my_notifications()")).rejects.toThrow(
        /permission denied/,
      );
      await db.exec("ROLLBACK TO SAVEPOINT denied; SAVEPOINT writes");
      await expect(
        db.query(
          "INSERT INTO user_notifications(recipient_id,event_key,kind) VALUES($1,'fake','tip_sent')",
          [buyer],
        ),
      ).rejects.toThrow(/permission denied/);
      await db.exec("ROLLBACK TO SAVEPOINT writes; RESET ROLE");
    }
    await db.query("SELECT set_config('request.jwt.claim.sub','',true)");
    await db.exec("SET LOCAL ROLE authenticated; SAVEPOINT no_user");
    await expect(db.query("SELECT public.my_notifications()")).rejects.toThrow(/Sign in/);
    await db.exec("ROLLBACK TO SAVEPOINT no_user; RESET ROLE");
  }));
it("paginates with one lookahead row and totals unread across pages", async () =>
  isolated(async () => {
    for (let i = 0; i < 22; i++)
      await db.query(
        "INSERT INTO user_notifications(recipient_id,event_key,kind,created_at) VALUES($1,$2,'tip_sent',now()+$3::interval)",
        [buyer, "page:" + i, i + " seconds"],
      );
    const first = await read(buyer);
    expect(first.rows).toHaveLength(21);
    expect(first.unread_count).toBe(22);
    const second = await read(buyer, false, 1);
    expect(second.rows).toHaveLength(2);
    expect(second.unread_count).toBe(22);
  }));
