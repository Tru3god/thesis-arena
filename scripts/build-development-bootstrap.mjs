import { readFile, readdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const normalize = (value) => value.replaceAll("\r\n", "\n").trimEnd() + "\n";
const hash = (value) => createHash("sha256").update(normalize(value)).digest("hex");
const excludedSchedule = "20261204151704_prepare_independent_settlement_schedule.sql";

// Keep dollar-quoted bodies, quoted strings and comments intact. Only top-level
// transaction wrappers are removed so the entire development setup is atomic.
export function sqlStatements(sql) {
  const result = [];
  let start = 0;
  for (let i = 0; i < sql.length; i++) {
    if (sql.startsWith("--", i)) {
      const end = sql.indexOf("\n", i + 2);
      i = end < 0 ? sql.length : end;
    } else if (sql.startsWith("/*", i)) {
      let depth = 1;
      i += 2;
      while (i < sql.length && depth) {
        if (sql.startsWith("/*", i)) {
          depth++;
          i += 2;
        } else if (sql.startsWith("*/", i)) {
          depth--;
          i += 2;
        } else i++;
      }
      if (depth) throw new Error("Unclosed SQL comment");
      i--;
    } else if (sql[i] === "'" || sql[i] === '"') {
      const quote = sql[i];
      const escapes = quote === "'" && /(?:^|[^A-Za-z0-9_$])[eE]$/.test(sql.slice(0, i));
      let closed = false;
      for (i++; i < sql.length; i++) {
        if (escapes && sql[i] === "\\") {
          i++;
          continue;
        }
        if (sql[i] === quote) {
          if (sql[i + 1] === quote) i++;
          else {
            closed = true;
            break;
          }
        }
      }
      if (!closed) throw new Error("Unclosed SQL quote");
    } else if (sql[i] === "$") {
      const tag = sql.slice(i).match(/^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/)?.[0];
      if (tag) {
        const end = sql.indexOf(tag, i + tag.length);
        if (end < 0) throw new Error("Unclosed SQL dollar quote");
        i = end + tag.length - 1;
      }
    } else if (sql[i] === ";") {
      result.push(sql.slice(start, i + 1));
      start = i + 1;
    }
  }
  if (sql.slice(start).trim()) result.push(sql.slice(start));
  return result;
}

const withoutLeadingComments = (sql) => {
  let i = 0;
  while (i < sql.length) {
    if (/\s/.test(sql[i])) {
      i++;
      continue;
    }
    if (sql.startsWith("--", i)) {
      const end = sql.indexOf("\n", i + 2);
      i = end < 0 ? sql.length : end;
    } else if (sql.startsWith("/*", i)) {
      let depth = 1;
      i += 2;
      while (i < sql.length && depth) {
        if (sql.startsWith("/*", i)) {
          depth++;
          i += 2;
        } else if (sql.startsWith("*/", i)) {
          depth--;
          i += 2;
        } else i++;
      }
      if (depth) throw new Error("Unclosed SQL comment");
    } else break;
  }
  return sql.slice(i).trim();
};

function body(sql) {
  let begins = 0,
    commits = 0;
  const statements = sqlStatements(sql).filter((statement) => {
    const command = withoutLeadingComments(statement);
    if (/^BEGIN\s*;$/i.test(command)) {
      begins++;
      return false;
    }
    if (/^COMMIT\s*;$/i.test(command)) {
      commits++;
      return false;
    }
    if (
      /^(?:BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE|PREPARE\s+TRANSACTION|START\s+TRANSACTION|END\s*;)/i.test(
        command,
      )
    )
      throw new Error("Unsupported top-level transaction command");
    return true;
  });
  if (begins !== commits || begins > 1) throw new Error("Unbalanced migration transaction");
  return statements.join("\n");
}

export async function buildDevelopmentBootstrap(directory = root) {
  const manifest = JSON.parse(
    await readFile(resolve(directory, "supabase/bootstrap/manifest.json"), "utf8"),
  );
  if (
    manifest.format !== "thesis-development-bootstrap-v1" ||
    !/^[a-f0-9]{40}$/.test(manifest.sourceCommit)
  )
    throw new Error("Invalid bootstrap manifest");
  const actual = (await readdir(resolve(directory, "supabase/migrations")))
    .filter((x) => x.endsWith(".sql"))
    .sort();
  const expected = manifest.migrations.map((x) => x.file).sort();
  if (
    new Set(expected).size !== expected.length ||
    JSON.stringify(actual) !== JSON.stringify(expected)
  )
    throw new Error("Migration list changed: review and update the development manifest");
  const omitted = manifest.migrations.filter((x) => !x.include);
  if (omitted.length !== 1 || omitted[0].file !== excludedSchedule)
    throw new Error("The production schedule must remain excluded");
  if (JSON.stringify(manifest.migrations.map((x) => x.file)) !== JSON.stringify(expected))
    throw new Error("Migration manifest must use chronological order");
  const sections = [
    body(await readFile(resolve(directory, "supabase/bootstrap/development-baseline.sql"), "utf8")),
  ];
  const applied = [];
  for (const item of manifest.migrations) {
    if (!/^\d{14}_[a-z0-9_]+\.sql$/.test(item.file) || !/^[a-f0-9]{64}$/.test(item.sha256))
      throw new Error("Invalid migration identity");
    const sql = await readFile(resolve(directory, "supabase/migrations", item.file), "utf8");
    if (hash(sql) !== item.sha256) throw new Error(`Migration changed: ${item.file}`);
    if (!item.include) continue;
    sections.push(`-- Applied development schema: ${item.file}\n${body(sql)}`);
    applied.push({ file: item.file, sha256: item.sha256 });
  }
  const receipt = JSON.stringify({
    sourceCommit: manifest.sourceCommit,
    applied,
    excluded: omitted,
  });
  sections.push(`CREATE TABLE thesis_private.development_bootstrap (
    id boolean PRIMARY KEY DEFAULT true CHECK(id), applied_at timestamptz NOT NULL DEFAULT now(), manifest jsonb NOT NULL
  );
  ALTER TABLE thesis_private.development_bootstrap ENABLE ROW LEVEL SECURITY;
  REVOKE ALL ON thesis_private.development_bootstrap FROM PUBLIC,anon,authenticated,service_role;
  INSERT INTO thesis_private.development_bootstrap(manifest) VALUES ('${receipt.replaceAll("'", "''")}'::jsonb);`);
  const sql = `-- GENERATED FRESH-DEVELOPMENT SETUP. Review before applying to an EMPTY disposable Supabase backend.
-- No connection is made by this generator. Production schedule is excluded.
-- This is a development snapshot, not Supabase CLI migration-history provisioning.
BEGIN;
SET LOCAL standard_conforming_strings=on;
SET LOCAL search_path=public,extensions,pg_catalog;
${sections.join("\n\n")}
COMMIT;
`;
  if (/cron\.schedule\s*\(|vault\.decrypted_secrets|srjausujcfoyoxypgbaj/i.test(sql))
    throw new Error("Production scheduling/reference detected in generated plan");
  return { sql, applied, excluded: omitted.map((x) => x.file), sha256: hash(sql) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { output: { type: "string" } } });
  if (!values.output)
    throw new Error("Use --output <new-file.sql>; this command only generates a plan");
  const plan = await buildDevelopmentBootstrap();
  await writeFile(resolve(values.output), plan.sql, { flag: "wx", mode: 0o600 });
  console.log(
    JSON.stringify({
      output: resolve(values.output),
      migrations: plan.applied.length,
      excluded: plan.excluded,
      sha256: plan.sha256,
    }),
  );
}
