import { test } from "node:test";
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
test("rejects artifacts with wrong identity/mint and preserves the disabled funding state", () => {
  assert.equal(describeMainnetBuild(binary).status, "built-not-deployed");
  assert.equal(describeMainnetBuild(binary).mainnetFundingEnabled, false);
  assert.throws(() => describeMainnetBuild(Buffer.alloc(100)));
  assert.throws(() => describeMainnetBuild(binary.subarray(0, 36)));
  assert.throws(() =>
    describeMainnetBuild(
      Buffer.concat([
        binary,
        new PublicKey("4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU").toBuffer(),
      ]),
    ),
  );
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
  const result = await inspectMainnetBudget(rpc, binary);
  assert.equal(result.transactionFeesIncluded, false);
  assert.equal(result.mainnetFundingEnabled, false);
  assert.equal(result.rentLamports.buffer, String((binary.length + 37) * 10));
  assert.equal(
    BigInt(result.conservativePeakRentLamports),
    BigInt(result.retainedRentLamports) + BigInt(result.rentLamports.buffer),
  );
  assert.equal(methods.includes("sendTransaction"), false);
  await assert.rejects(
    inspectMainnetBudget(async () => "devnet", binary),
    /not Solana mainnet/,
  );
  await assert.rejects(
    inspectMainnetBudget(
      async (method) => (method === "getGenesisHash" ? MAINNET_GENESIS : { value: {} }),
      binary,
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
