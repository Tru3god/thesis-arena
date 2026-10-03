import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
const root = new URL("../supabase/", import.meta.url);
const names = await readdir(new URL("migrations/", root));
const alice = "11111111-1111-4111-8111-111111111111";
await test("Database data flows with the existing Stage B schema", async (t) => {
  const db = new PGlite();
  try {
    await db.exec(await readFile(new URL("tests/fixtures/stage-b.sql", root), "utf8"));
    await db.exec(
      await readFile(
        new URL(
          `migrations/${names.find((n) => n.endsWith("_complete_thesis_architecture.sql"))}`,
          root,
        ),
        "utf8",
      ),
    );
    await db.query("INSERT INTO auth.users(id) VALUES($1)", [alice]);
    await db.exec("BEGIN; SET LOCAL ROLE authenticated");
    await db.query("SELECT set_config('request.jwt.claim.sub',$1,true)", [alice]);
    const publication = await db.query(
      `INSERT INTO theses(id,author_id,asset,ticker,position,headline,reasoning,conviction,horizon,invalidation)
   SELECT ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,$1,'Bitcoin','BTC',CASE WHEN n%2=0 THEN 'Bullish' ELSE 'Bearish' END,'A measured prediction',repeat('r',60),7,'12 months',repeat('i',20) FROM generate_series(1,70) n RETURNING id`,
      [alice],
    );
    const id = publication.rows[0].id;
    await t.test(
      "feed pages reach records beyond the former 60-row cap without repeating ties",
      async () => {
        const ids = [];
        for (let page = 0; page < 4; page++)
          ids.push(
            ...(
              await db.query(
                "SELECT id FROM theses WHERE is_demo=false AND status IN ('published','resolved') ORDER BY created_at DESC,id DESC LIMIT 20 OFFSET $1",
                [page * 20],
              )
            ).rows.map((r) => r.id),
          );
        assert.equal(ids.length, 70);
        assert.equal(new Set(ids).size, 70);
      },
    );
    await t.test("direction and ticker filters use database records", async () => {
      const rows = await db.query(
        "SELECT id FROM theses WHERE is_demo=false AND ticker='BTC' AND position='Bullish'",
      );
      assert.equal(rows.rows.length, 35);
      assert.equal((await db.query("SELECT id FROM theses WHERE ticker='ETH'")).rows.length, 0);
    });
    for (const [table, body] of [
      ["thesis_comments", "Retry-safe comment"],
      ["thesis_updates", "Retry-safe author update"],
    ])
      await t.test(`${table} retries append once without changing the original`, async () => {
        const key =
          table === "thesis_comments"
            ? "44444444-4444-4444-8444-444444444444"
            : "55555555-5555-4555-8555-555555555555";
        const sql = `INSERT INTO ${table}(id,thesis_id,author_id,body) VALUES($1,$2,$3,$4) ON CONFLICT(id) DO NOTHING`;
        await db.query(sql, [key, id, alice, body]);
        await db.query(sql, [key, id, alice, "An ambiguous retry with changed text"]);
        const rows = await db.query(`SELECT body FROM ${table} WHERE id=$1`, [key]);
        assert.equal(rows.rows.length, 1);
        assert.equal(rows.rows[0].body, body);
      });
    await t.test("duplicate publication ID cannot create another thesis", async () => {
      await assert.rejects(
        () =>
          db.query(
            `INSERT INTO theses(id,author_id,asset,ticker,position,headline,reasoning,conviction,horizon,invalidation) VALUES($1,$2,'Bitcoin','BTC','Bullish','An accidental duplicate',repeat('r',60),7,'12 months',repeat('i',20))`,
            [id, alice],
          ),
        (e) => e.code === "23505",
      );
    });
    await db.exec("ROLLBACK");
  } finally {
    await db.close();
  }
});
