import { readFile, writeFile, realpath } from "node:fs/promises";
import { resolve, dirname, relative, isAbsolute } from "node:path";
import { decodeBundle } from "./devnet-deploy.mjs";
async function main() {
  const [inputDirectory, outputFile] = process.argv.slice(2);
  if (!inputDirectory || !outputFile) throw new Error();
  const repo = await realpath(resolve(import.meta.dirname, "../../.."));
  const input = await realpath(resolve(inputDirectory));
  const output = resolve(await realpath(dirname(resolve(outputFile))), resolve(outputFile).split(/[/\\]/).at(-1));
  for (const path of [input, output]) {
    const rel = relative(repo, path);
    if (!rel || (!rel.startsWith(".." + "/") && !isAbsolute(rel))) throw new Error();
  }
  const bundle = {};
  for (const [name, file] of Object.entries({ authority: "test-authority.json", program: "program.json", buffer: "buffer.json" })) bundle[name] = JSON.parse(await readFile(resolve(input, file), "utf8"));
  decodeBundle(JSON.stringify(bundle)); // Reject all non-pinned/user/production wallets.
  await writeFile(output, JSON.stringify(bundle), { mode: 0o600, flag: "wx" });
  console.log("Validated disposable devnet signer bundle written privately outside the repository. Contents were not printed.");
}
main().catch(() => { console.error("Could not prepare the disposable bundle. Check the existing pinned test files and an unused output path outside the repository. No credentials printed."); process.exitCode = 1; });
