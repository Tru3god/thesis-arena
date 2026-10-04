// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { readFollowList } from "@/lib/follow-list.server";
import { followListInput, followStatusListInput } from "@/lib/follow-list-input";
const alice = "11111111-1111-4111-8111-111111111111",
  bob = "22222222-2222-4222-8222-222222222222";
const members = Array.from(
  { length: 45 },
  (_, index) => `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
);
let db: PGlite;
let fail = "";
const requested: string[] = [];
const transport: typeof fetch = async (request) => {
  const url = new URL(String(request));
  const table = url.pathname.split("/").pop();
  requested.push(url.toString());
  await db.exec("BEGIN; SET LOCAL ROLE anon");
  try {
    if (table === fail) throw new Error("fixture offline");
    let result;
    if (table === "profile_follows") {
      const owner = url.searchParams.has("following_id") ? "following_id" : "follower_id";
      const person = owner === "following_id" ? "follower_id" : "following_id";
      const id = url.searchParams.get(owner)!.replace(/^eq\./, "");
      result = await db.query(
        `SELECT follower_id,following_id FROM profile_follows WHERE ${owner}=$1 ORDER BY ${person} LIMIT $2 OFFSET $3`,
        [id, Number(url.searchParams.get("limit")), Number(url.searchParams.get("offset") ?? 0)],
      );
    } else {
      expect(url.searchParams.get("select")).toBe("id,username,display_name,avatar_url");
      const ids =
        url.searchParams
          .get("id")!
          .match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g) ?? [];
      result = await db.query(
        "SELECT id,username,display_name,avatar_url FROM profiles WHERE id=ANY($1::uuid[]) ORDER BY id DESC",
        [ids],
      );
    }
    await db.exec("COMMIT");
    return Response.json(result.rows);
  } catch {
    await db.exec("ROLLBACK");
    return Response.json({ message: "Read failed" }, { status: 500 });
  }
};
const client = createClient<Database>("https://fixture.supabase.co", "fixture-public-key", {
  auth: { persistSession: false },
  global: { fetch: transport },
});
beforeAll(async () => {
  db = new PGlite();
  await db.exec(await readFile("supabase/tests/fixtures/stage-b.sql", "utf8"));
  await db.exec(
    await readFile("supabase/migrations/20261003190542_complete_thesis_architecture.sql", "utf8"),
  );
  await db.exec(await readFile("supabase/migrations/20261003211329_discovery_follows.sql", "utf8"));
  for (const id of [alice, bob, ...members])
    await db.query("INSERT INTO auth.users(id) VALUES($1)", [id]);
  for (const id of members)
    await db.query("INSERT INTO profile_follows(follower_id,following_id) VALUES($1,$2)", [
      alice,
      id,
    ]);
  for (const id of members.slice(0, 3))
    await db.query("INSERT INTO profile_follows(follower_id,following_id) VALUES($1,$2)", [
      id,
      alice,
    ]);
  await db.query("INSERT INTO profile_follows(follower_id,following_id) VALUES($1,$2)", [
    bob,
    members[0],
  ]);
});
afterAll(async () => {
  await db.close();
});
describe("public follow-list reads through Supabase and PostgreSQL", () => {
  it("retrieves the correct direction without exposing unrelated relationships", async () => {
    const followers = await readFollowList(client, { userId: alice, kind: "followers" });
    expect(followers.people.map((person) => person.id)).toEqual(members.slice(0, 3));
    expect(followers.hasMore).toBe(false);
    const other = await readFollowList(client, { userId: members[0], kind: "followers" });
    expect(new Set(other.people.map((person) => person.id))).toEqual(new Set([alice, bob]));
    expect(Object.keys(other.people[0]!)).toEqual(["id", "username", "display_name", "avatar_url"]);
  });
  it("paginates beyond 20 people without repeats and preserves ID order across profile responses", async () => {
    const all: string[] = [];
    for (let page = 0; page < 3; page++) {
      const result = await readFollowList(client, { userId: alice, kind: "following", page });
      expect(result.hasMore).toBe(page < 2);
      expect(result.people).toHaveLength(page < 2 ? 20 : 5);
      all.push(...result.people.map((person) => person.id));
    }
    expect(all).toEqual(members);
    expect(new Set(all).size).toBe(45);
  });
  it("returns real empty lists without requesting arbitrary profiles", async () => {
    requested.length = 0;
    expect(await readFollowList(client, { userId: bob, kind: "followers" })).toEqual({
      people: [],
      hasMore: false,
    });
    expect(requested).toHaveLength(1);
  });
  it("distinguishes failures from empty results", async () => {
    fail = "profile_follows";
    await expect(readFollowList(client, { userId: alice, kind: "followers" })).rejects.toThrow(
      "Could not load this follow list",
    );
    fail = "profiles";
    await expect(readFollowList(client, { userId: alice, kind: "followers" })).rejects.toThrow(
      "Could not load people",
    );
    fail = "";
  });
  it("rejects invalid identities, directions, pages and oversized status batches", () => {
    expect(followListInput.safeParse({ userId: "other", kind: "followers" }).success).toBe(false);
    expect(followListInput.safeParse({ userId: alice, kind: "private" }).success).toBe(false);
    expect(followListInput.safeParse({ userId: alice, kind: "followers", page: -1 }).success).toBe(
      false,
    );
    expect(followStatusListInput.safeParse({ userIds: members.slice(0, 21) }).success).toBe(false);
    expect(followStatusListInput.safeParse({ userIds: members.slice(0, 20) }).success).toBe(true);
  });
});
