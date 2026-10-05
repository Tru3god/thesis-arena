// @vitest-environment node
import { beforeAll, afterAll, describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { publishRecord } from "@/lib/thesis-publishing.server";
import type { ThesisInput } from "@/lib/thesis-input";
const alice = "11111111-1111-4111-8111-111111111111";
let db: PGlite;
let submitted: Record<string, unknown>;
async function asCaller<T>(work: () => Promise<T>): Promise<T> {
  await db.exec("BEGIN; SET LOCAL ROLE authenticated");
  try {
    await db.query("SELECT set_config('request.jwt.claim.sub',$1,true)", [alice]);
    const result = await work();
    await db.exec("COMMIT");
    return result;
  } catch (error) {
    await db.exec("ROLLBACK");
    throw error;
  }
}
async function insert(row: Record<string, unknown>) {
  const keys = Object.keys(row);
  return asCaller(() =>
    db.query(
      `INSERT INTO public.theses (${keys.map((key) => `"${key}"`).join(",")}) VALUES (${keys.map((_, index) => `$${index + 1}`).join(",")}) RETURNING id,slug,created_at`,
      keys.map((key) => row[key]),
    ),
  );
}
// Minimal PostgREST transport: production Supabase client serializes the real
// publishRecord payload; every request executes SQL with the authenticated role.
const transport: typeof fetch = async (request, init) => {
  const url = new URL(String(request));
  const table = url.pathname.split("/").pop();
  const id = url.searchParams.get("id")?.replace(/^eq\./, "");
  try {
    if (init?.method === "POST") {
      submitted = JSON.parse(String(init.body));
      const result = await insert(submitted);
      return Response.json(result.rows[0], { status: 201 });
    }
    const result = await asCaller(() =>
      table === "profiles"
        ? db.query("SELECT id FROM profiles WHERE id=$1", [id])
        : db.query("SELECT * FROM theses WHERE id=$1 AND author_id=$2", [
            id,
            url.searchParams.get("author_id")?.replace(/^eq\./, ""),
          ]),
    );
    return Response.json(result.rows);
  } catch (error) {
    const failure = error as { code: string; message: string };
    return Response.json(
      { code: failure.code, message: failure.message, details: null, hint: null },
      { status: 400 },
    );
  }
};
beforeAll(async () => {
  db = new PGlite();
  await db.exec(await readFile("supabase/tests/fixtures/stage-b.sql", "utf8"));
  await db.exec(
    await readFile("supabase/migrations/20261003190542_complete_thesis_architecture.sql", "utf8"),
  );
  await db.exec(await readFile("supabase/migrations/20261003232044_token_tracking.sql", "utf8"));
  await db.exec(await readFile("supabase/migrations/20261005003828_unified_markets.sql", "utf8"));
  await db.query("INSERT INTO auth.users(id) VALUES($1)", [alice]);
});
afterAll(async () => {
  await db.close();
});
describe("production publication payload against real PostgreSQL guards", () => {
  for (const position of ["Bullish", "Bearish"] as const) {
    it(`publishes ${position} and retries the same record through the Supabase client`, async () => {
      const client = createClient<Database>("https://fixture.supabase.co", "fixture-public-key", {
        auth: { persistSession: false },
        global: { fetch: transport, headers: { Authorization: "Bearer fixture-principal" } },
      });
      const input: ThesisInput = {
        asset: "Ethereum",
        ticker: "ETH",
        position,
        headline: "A measurable price prediction",
        reasoning:
          "A detailed argument with enough reasoning to test a real publication against the existing database guards.",
        conviction: 9,
        horizon: "3 months",
        target: "3000",
        invalidation: "The original assumptions no longer hold.",
        evidence: [],
      };
      const id = crypto.randomUUID();
      const first = await publishRecord(client, alice, input, id);
      const retry = await publishRecord(client, alice, input, id);
      expect(retry).toEqual(first);
      const row = (
        await db.query<Record<string, unknown>>("SELECT * FROM theses WHERE id=$1", [id])
      ).rows[0]!;
      expect(row["position"]).toBe(position);
      expect(row["direction"]).toBe(position.toLowerCase());
      expect(row["user_id"]).toBe(alice);
      expect(row["target_price"]).toBe("3000");
      expect(row["asset_name"]).toBe(input.asset);
      expect(row["time_horizon"]).toBe(input.horizon);
      expect(submitted).not.toHaveProperty("created_at");
      // Reproduce the reported pre-fix failure without changing stored originals.
      await expect(
        insert({
          ...submitted,
          id: crypto.randomUUID(),
          slug: `thesis-${crypto.randomUUID()}`,
          direction: position,
        }),
      ).rejects.toThrow("Conflicting prediction directions");
      expect(
        (
          await db.query<{ count: number }>("SELECT count(*) AS count FROM theses WHERE id=$1", [
            id,
          ])
        ).rows[0]?.["count"],
      ).toBe(1);
    });
  }
});
