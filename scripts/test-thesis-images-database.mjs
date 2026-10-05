import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
const db = new PGlite();
const alice = "11111111-1111-4111-8111-111111111111",
  bob = "22222222-2222-4222-8222-222222222222",
  id = "33333333-3333-4333-8333-333333333333";
async function as(user, action, role = "authenticated") {
  await db.exec("BEGIN");
  try {
    await db.exec(`SET LOCAL ROLE ${role}`);
    await db.query("SELECT set_config('request.jwt.claim.sub',$1,true)", [user ?? ""]);
    const result = await action();
    await db.exec("COMMIT");
    return result;
  } catch (err) {
    await db.exec("ROLLBACK");
    throw err;
  }
}
try {
  await db.exec(await readFile("supabase/tests/fixtures/stage-b.sql", "utf8"));
  await db.exec(
    `CREATE SCHEMA storage; CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]); CREATE TABLE storage.objects(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),bucket_id text REFERENCES storage.buckets(id),name text,owner_id text,metadata jsonb); CREATE FUNCTION storage.foldername(text) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$ SELECT (string_to_array($1,'/'))[1:array_length(string_to_array($1,'/'),1)-1] $$; ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY; GRANT USAGE ON SCHEMA storage TO anon,authenticated; GRANT ALL ON storage.objects TO anon,authenticated; CREATE POLICY broadly_permissive ON storage.objects FOR ALL TO anon,authenticated USING(true) WITH CHECK(true);`,
  );
  const files = await readdir("supabase/migrations");
  await db.exec(
    await readFile(
      "supabase/migrations/" + files.find((x) => x.endsWith("_complete_thesis_architecture.sql")),
      "utf8",
    ),
  );
  await db.query("INSERT INTO auth.users(id) VALUES($1),($2)", [alice, bob]);
  const makeThesis = (paths, tid = crypto.randomUUID()) =>
    db.query(
      `INSERT INTO theses(id,author_id,asset,ticker,position,headline,reasoning,conviction,horizon,invalidation,image_paths) VALUES($1,$2,'Bitcoin','BTC','Bullish','A published analysis',repeat('r',50),7,'1 month','Specific original criteria',$3) RETURNING *`,
      [tid, alice, paths],
    );
  const legacy = (
    await db.query(
      `INSERT INTO theses(author_id,asset,ticker,position,headline,reasoning,conviction,horizon,invalidation) VALUES($1,'Bitcoin','BTC','Bullish','A published analysis',repeat('r',50),7,'1 month','Specific original criteria') RETURNING *`,
      [alice],
    )
  ).rows[0];
  await db.exec(
    await readFile(
      "supabase/migrations/" + files.find((x) => x.endsWith("_thesis_image_attachments.sql")),
      "utf8",
    ),
  );
  const preserved = (await db.query("SELECT * FROM theses WHERE id=$1", [legacy.id])).rows[0];
  assert.deepEqual(preserved.image_paths, []);
  delete preserved.image_paths;
  assert.deepEqual(preserved, legacy);
  const bucket = (await db.query("SELECT * FROM storage.buckets WHERE id='thesis-images'")).rows[0];
  assert.equal(bucket.public, false);
  assert.equal(bucket.file_size_limit, 5242880);
  assert.deepEqual(bucket.allowed_mime_types, ["image/png"]);
  const paths = Array.from({ length: 11 }, () => `${alice}/${id}/${crypto.randomUUID()}.png`);
  for (const path of paths)
    await as(alice, () =>
      db.query(
        "INSERT INTO storage.objects(bucket_id,name,owner_id,metadata) VALUES('thesis-images',$1,$2,$3)",
        [path, alice, { size: 100, mimetype: "image/png" }],
      ),
    );
  assert.equal(
    (
      await as(
        null,
        () =>
          db.query(
            "SELECT count(*)::int AS n FROM storage.objects WHERE bucket_id='thesis-images'",
          ),
        "anon",
      )
    ).rows[0].n,
    0,
  );
  assert.equal(
    (
      await as(bob, () =>
        db.query("SELECT count(*)::int AS n FROM storage.objects WHERE bucket_id='thesis-images'"),
      )
    ).rows[0].n,
    0,
  );
  await assert.rejects(
    as(bob, () =>
      db.query(
        "INSERT INTO storage.objects(bucket_id,name,owner_id,metadata) VALUES('thesis-images',$1,$2,$3)",
        [`${alice}/${id}/${crypto.randomUUID()}.png`, bob, { size: 100, mimetype: "image/png" }],
      ),
    ),
  );
  await assert.rejects(makeThesis(paths, id));
  await assert.rejects(makeThesis([paths[0], paths[0]], id));
  await assert.rejects(makeThesis([`${bob}/${id}/${crypto.randomUUID()}.png`], id));
  await assert.rejects(makeThesis([`${alice}/${id}/${crypto.randomUUID()}.png`], id));
  await as(alice, () => makeThesis(paths.slice(0, 10), id));
  assert.equal(
    (
      await as(
        null,
        () =>
          db.query(
            "SELECT count(*)::int AS n FROM storage.objects WHERE bucket_id='thesis-images'",
          ),
        "anon",
      )
    ).rows[0].n,
    10,
  );
  assert.equal(
    (
      await as(bob, () =>
        db.query("SELECT count(*)::int AS n FROM storage.objects WHERE bucket_id='thesis-images'"),
      )
    ).rows[0].n,
    10,
  );
  assert.equal(
    (
      await as(alice, () =>
        db.query(
          "UPDATE storage.objects SET metadata='{}' WHERE bucket_id='thesis-images' RETURNING *",
        ),
      )
    ).rows.length,
    0,
  );
  assert.equal(
    (
      await as(alice, () =>
        db.query("DELETE FROM storage.objects WHERE bucket_id='thesis-images' RETURNING *"),
      )
    ).rows.length,
    0,
  );
  await assert.rejects(db.query("UPDATE theses SET image_paths='{}' WHERE id=$1", [id]));
  await db.query("INSERT INTO storage.buckets(id,name,public) VALUES('other','other',true)");
  await as(alice, () =>
    db.query(
      "INSERT INTO storage.objects(bucket_id,name,owner_id) VALUES('other','unchanged-other-bucket',$1)",
      [alice],
    ),
  );
  assert.equal(
    (
      await as(alice, () =>
        db.query("DELETE FROM storage.objects WHERE bucket_id='other' RETURNING *"),
      )
    ).rows.length,
    1,
  );
  console.log(
    "Thesis images SQL: legacy preservation, private drafts, public published reads, author ownership, ten-image limit, missing/duplicate images, immutable files and unaffected other buckets verified.",
  );
} finally {
  await db.close();
}
