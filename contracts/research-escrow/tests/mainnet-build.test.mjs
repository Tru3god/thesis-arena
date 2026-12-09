import { test } from "node:test";
import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import assert from "node:assert/strict";
import { PublicKey } from "@solana/web3.js";
import { manifest, describeMainnetBuild } from "./mainnet-artifact.mjs";
import { MAINNET_GENESIS, inspectMainnetBudget, readOnlyRpc } from "./mainnet-budget.mjs";

// A marker fixture for packaging/inspection tests, not executable program evidence.
const binary = Buffer.concat([
  Buffer.from([0x7f, 0x45, 0x4c, 0x46]),
  new PublicKey(manifest.program).toBuffer(),
  new PublicKey(manifest.usdcMint).toBuffer(),
]);
const evidence = {
  schema: "thesis-escrow-vm-proof-v1",
  completed: true,
  network: "mainnet",
  program: manifest.program,
  usdcMint: manifest.usdcMint,
  byteLength: binary.length,
  sha256: createHash("sha256").update(binary).digest("hex"),
};
test("requires completed VM evidence bound to the exact ELF, program, mint and network", () => {
  assert.equal(describeMainnetBuild(binary, evidence).status, "built-not-deployed");
  assert.equal(describeMainnetBuild(binary, evidence).mainnetFundingEnabled, false);
  assert.throws(() => describeMainnetBuild(binary));
  assert.throws(() => describeMainnetBuild(Buffer.alloc(100), evidence));
  const altered = Buffer.from(binary);
  altered[20] ^= 1;
  assert.throws(() => describeMainnetBuild(altered, evidence), /checksum/);
  for (const change of [
    { network: "devnet" },
    { program: "wrong" },
    { usdcMint: "wrong" },
    { completed: false },
    { sha256: "wrong" },
    { byteLength: binary.length + 1 },
  ])
    assert.throws(() => describeMainnetBuild(binary, { ...evidence, ...change }));
});
test("inspects only fresh mainnet accounts and separates peak rent from network fees", async () => {
  const methods = [];
  const rpc = async (method, params) => {
    methods.push(method);
    if (method === "getGenesisHash") return MAINNET_GENESIS;
    if (method === "getAccountInfo") return { value: null };
    if (method === "getBalance") return { value: 9999999 };
    if (method === "getMinimumBalanceForRentExemption") return params[0] * 10;
    throw new Error("Unexpected RPC call");
  };
  const result = await inspectMainnetBudget(rpc, binary, evidence);
  assert.equal(result.transactionFeesIncluded, false);
  assert.equal(result.mainnetFundingEnabled, false);
  assert.equal(result.rentLamports.buffer, String((binary.length + 37) * 10));
  assert.equal(
    BigInt(result.conservativePeakRentLamports),
    BigInt(result.retainedRentLamports) + BigInt(result.rentLamports.buffer),
  );
  assert.equal(methods.includes("sendTransaction"), false);
  await assert.rejects(
    inspectMainnetBudget(async () => "devnet", binary, evidence),
    /not Solana mainnet/,
  );
  await assert.rejects(
    inspectMainnetBudget(
      async (method) => (method === "getGenesisHash" ? MAINNET_GENESIS : { value: {} }),
      binary,
      evidence,
    ),
    /already exists/,
  );
  await assert.rejects(
    inspectMainnetBudget(
      async (method) =>
        method === "getGenesisHash"
          ? MAINNET_GENESIS
          : method === "getAccountInfo"
            ? { value: null }
            : { value: Number.MAX_SAFE_INTEGER + 1 },
      binary,
      evidence,
    ),
    /Invalid RPC/,
  );
});
test("RPC wrapper refuses writes and redacts provider credentials from failures", async () => {
  let requests = 0;
  const rpc = readOnlyRpc("https://example.com/?api-key=PRIVATE_TEST_MARKER", async () => {
    requests++;
    throw new Error("PRIVATE_TEST_MARKER");
  });
  await assert.rejects(rpc("sendTransaction", []), /read-only/);
  assert.equal(requests, 0);
  await assert.rejects(
    rpc("getGenesisHash", []),
    (error) => !error.message.includes("PRIVATE_TEST_MARKER"),
  );
  assert.equal(requests, 1);
  assert.throws(() => readOnlyRpc("http://example.com"));
});

test("actual budget CLI loads the artifact's VM proof and refuses a missing proof", async () => {
  const folder = await mkdtemp(resolve(tmpdir(), "thesis-budget-cli-"));
  const script = resolve(import.meta.dirname, "mainnet-budget.mjs");
  const artifact = resolve(folder, "program.so");
  const proof = resolve(folder, "vm-proof.json");
  try {
    await writeFile(artifact, binary);
    await writeFile(proof, JSON.stringify(evidence));
    const runner = `
      import {pathToFileURL} from 'node:url';
      process.argv = ['node', ${JSON.stringify(script)}, ${JSON.stringify(artifact)}];
      globalThis.fetch = async (_url, options) => {
        const {method, params} = JSON.parse(options.body);
        const result = method === 'getGenesisHash' ? ${JSON.stringify(MAINNET_GENESIS)}
          : method === 'getAccountInfo' ? {value:null}
          : method === 'getBalance' ? {value:10000000}
          : params[0] * 10;
        return {ok:true,json:async()=>({result})};
      };
      await import(pathToFileURL(${JSON.stringify(script)}).href);
    `;
    const output = execFileSync(process.execPath, ["--input-type=module", "-e", runner], {
      encoding: "utf8",
    });
    assert.equal(JSON.parse(output).status, "rent-inspection-only");
    assert.equal(JSON.parse(output).mainnetFundingEnabled, false);
    await rm(proof);
    const missing = spawnSync(process.execPath, ["--input-type=module", "-e", runner], {
      encoding: "utf8",
    });
    assert.equal(missing.status, 1);
    assert.equal(missing.stdout, "");
    assert.match(missing.stderr, /inspection failed/);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
