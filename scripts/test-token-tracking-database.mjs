import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
const dir = new URL("../supabase/migrations/", import.meta.url);
const files = await readdir(dir);
const migration = (suffix) =>
  readFile(
    new URL(
      files.find((name) => name.endsWith(suffix)),
      dir,
    ),
    "utf8",
  );
const alice = "11111111-1111-4111-8111-111111111111",
  bob = "22222222-2222-4222-8222-222222222222";
await test("Token tracking database ownership and immutable identity", async (t) => {
  const db = new PGlite();
  async function as(user, sql, params = [], role = "authenticated") {
    await db.exec("BEGIN");
    try {
      await db.exec(`SET LOCAL ROLE ${role}`);
      await db.query("SELECT set_config('request.jwt.claim.sub',$1,true)", [user ?? ""]);
      const result = await db.query(sql, params);
      await db.exec("COMMIT");
      return result;
    } catch (error) {
      await db.exec("ROLLBACK");
      throw error;
    }
  }
  try {
    await db.exec(
      await readFile(new URL("../supabase/tests/fixtures/stage-b.sql", import.meta.url), "utf8"),
    );
    await db.exec(await migration("_complete_thesis_architecture.sql"));
    await db.query("INSERT INTO auth.users(id) VALUES($1),($2)", [alice, bob]);
    const existing = (
      await db.query(
        "INSERT INTO theses(author_id,asset,ticker,position,headline,reasoning,conviction,horizon,target,invalidation) VALUES($1,'Bitcoin','BTC','Bullish','A genuine prediction',repeat('r',60),7,'1 month','100',repeat('i',20)) RETURNING *",
        [alice],
      )
    ).rows[0];
    // Model existing Supabase defaults that can otherwise expose new objects.
    await db.exec(
      "ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon,authenticated; ALTER DEFAULT PRIVILEGES IN SCHEMA thesis_private GRANT EXECUTE ON FUNCTIONS TO anon,authenticated;",
    );
    await db.exec(await migration("_token_tracking.sql"));
    await t.test(
      "preserves all legacy content without fabricating a token association",
      async () => {
        const row = (await db.query("SELECT * FROM theses WHERE id=$1", [existing.id])).rows[0];
        assert.equal(row.market_token_id, null);
        delete row.market_token_id;
        assert.deepEqual(row, existing);
      },
    );
    await t.test("stamps server time and stores one watch per owner and token", async () => {
      const row = (
        await as(
          alice,
          "INSERT INTO token_watchlist(user_id,token_id,created_at) VALUES($1,'bitcoin','1900-01-01') RETURNING *",
          [alice],
        )
      ).rows[0];
      assert.ok(new Date(row.created_at).getFullYear() > 2020);
      await assert.rejects(
        as(alice, "INSERT INTO token_watchlist(user_id,token_id) VALUES($1,'bitcoin')", [alice]),
        /duplicate/,
      );
      await as(bob, "INSERT INTO token_watchlist(user_id,token_id) VALUES($1,'bitcoin')", [bob]);
    });
    await t.test("isolates owners and rejects impersonation", async () => {
      const rows = (await as(alice, "SELECT * FROM token_watchlist")).rows;
      assert.equal(rows.length, 1);
      assert.equal(rows[0].user_id, alice);
      await assert.rejects(
        as(alice, "INSERT INTO token_watchlist(user_id,token_id) VALUES($1,'ethereum')", [bob]),
        /row-level security/,
      );
      assert.equal(
        (await as(alice, "DELETE FROM token_watchlist WHERE user_id=$1 RETURNING *", [bob])).rows
          .length,
        0,
      );
    });
    await t.test(
      "denies anonymous access, update and truncate despite default grants",
      async () => {
        await assert.rejects(
          as(null, "SELECT * FROM token_watchlist", [], "anon"),
          /permission denied/,
        );
        await assert.rejects(
          as(null, "INSERT INTO token_watchlist VALUES($1,'ethereum',now())", [alice], "anon"),
          /permission denied/,
        );
        await assert.rejects(
          as(alice, "UPDATE token_watchlist SET token_id='ethereum'"),
          /permission denied/,
        );
        await assert.rejects(as(alice, "TRUNCATE token_watchlist"), /permission denied/);
      },
    );
    await t.test("checks canonical ID syntax and profile foreign key", async () => {
      await assert.rejects(
        as(alice, "INSERT INTO token_watchlist VALUES($1,'../../secret',now())", [alice]),
        /check constraint/,
      );
      await assert.rejects(
        db.query(
          "INSERT INTO token_watchlist VALUES('44444444-4444-4444-8444-444444444444','ethereum',now())",
        ),
        /foreign key/,
      );
    });
    await t.test("allows new linked publication and blocks any later identity edit", async () => {
      const linked = (
        await as(
          alice,
          "INSERT INTO theses(author_id,asset,ticker,position,headline,reasoning,conviction,horizon,target,invalidation,market_token_id) VALUES($1,'Bitcoin','BTC','Bullish','A linked prediction',repeat('r',60),7,'1 month','100',repeat('i',20),'bitcoin') RETURNING id",
          [alice],
        )
      ).rows[0].id;
      await assert.rejects(
        db.query("UPDATE theses SET market_token_id='ethereum' WHERE id=$1", [linked]),
        /token identity is immutable/,
      );
      await assert.rejects(
        db.query("UPDATE theses SET market_token_id='bitcoin' WHERE id=$1", [existing.id]),
        /token identity is immutable/,
      );
      await assert.rejects(
        as(alice, "UPDATE theses SET market_token_id='ethereum' WHERE id=$1", [linked]),
        /permission denied/,
      );
      await assert.rejects(
        db.query("UPDATE theses SET reasoning=repeat('changed',20) WHERE id=$1", [linked]),
        /immutable/,
      );
      await db.query("UPDATE theses SET resolved_at=now(),resolution='Outcome noted' WHERE id=$1", [
        linked,
      ]);
      assert.equal(
        (await db.query("SELECT market_token_id FROM theses WHERE id=$1", [linked])).rows[0]
          .market_token_id,
        "bitcoin",
      );
    });
    await t.test("allows owner removal without changing other accounts", async () => {
      assert.equal(
        (
          await as(
            alice,
            "DELETE FROM token_watchlist WHERE user_id=$1 AND token_id='bitcoin' RETURNING *",
            [alice],
          )
        ).rows.length,
        1,
      );
      assert.equal((await as(bob, "SELECT * FROM token_watchlist")).rows.length, 1);
    });
    await t.test(
      "passes catalog verification and refuses to overwrite an existing implementation",
      async () => {
        await db.exec(
          await readFile(new URL("../supabase/verify_token_tracking.sql", import.meta.url), "utf8"),
        );
        await assert.rejects(db.exec(await migration("_token_tracking.sql")), /already exists/);
        await db.exec("ROLLBACK");
        assert.equal((await db.query("SELECT count(*) AS n FROM token_watchlist")).rows[0].n, 1);
      },
    );
  } finally {
    await db.close();
  }
});
