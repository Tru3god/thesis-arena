import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { pathToFileURL } from "node:url";
import { manifest, describeMainnetBuild } from "./mainnet-artifact.mjs";

export const MAINNET_GENESIS = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
const methods = new Set([
  "getGenesisHash",
  "getBalance",
  "getAccountInfo",
  "getMinimumBalanceForRentExemption",
]);
export function readOnlyRpc(endpoint, fetcher = fetch) {
  const url = new URL(endpoint);
  assert(
    url.protocol === "https:" && !url.username && !url.password && !url.hash,
    "Invalid mainnet RPC configuration",
  );
  return async (method, params) => {
    assert(methods.has(method), "Only read-only inspection is supported");
    try {
      const response = await fetcher(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        redirect: "error",
        signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) throw new Error();
      const body = await response.json();
      if (body.error || !("result" in body)) throw new Error();
      return body.result;
    } catch {
      throw new Error("Mainnet read failed. Check RPC access and retry. No transaction was sent.");
    }
  };
}
const lamports = (value) => {
  assert(Number.isSafeInteger(value) && value >= 0, "Invalid RPC lamport amount");
  return BigInt(value);
};
export async function inspectMainnetBudget(rpc, binary, evidence) {
  const build = describeMainnetBuild(binary, evidence);
  assert.equal(await rpc("getGenesisHash", []), MAINNET_GENESIS, "RPC is not Solana mainnet");
  const commitment = { commitment: "finalized" };
  for (const address of [manifest.program, manifest.buffer]) {
    const result = await rpc("getAccountInfo", [address, { ...commitment, encoding: "base64" }]);
    assert(result && "value" in result, "Incomplete account response");
    assert.equal(
      result.value,
      null,
      "Program or buffer already exists. Verify its receipt before planning another deployment.",
    );
  }
  const balance = lamports((await rpc("getBalance", [manifest.payer, commitment])).value);
  const sizes = {
    program: 36,
    programData: binary.length + 45,
    buffer: binary.length + 37,
    config: 137,
  };
  const rents = {};
  for (const [name, size] of Object.entries(sizes))
    rents[name] = lamports(await rpc("getMinimumBalanceForRentExemption", [size, commitment]));
  const retained = rents.program + rents.programData + rents.config;
  const peak = retained + rents.buffer;
  return {
    status: "rent-inspection-only",
    observedAt: new Date().toISOString(),
    program: build.program,
    sha256: build.sha256,
    byteLength: binary.length,
    fundingSource: manifest.payer,
    fundingSourceBalanceLamports: String(balance),
    sizes,
    rentLamports: Object.fromEntries(
      Object.entries(rents).map(([name, value]) => [name, String(value)]),
    ),
    retainedRentLamports: String(retained),
    conservativePeakRentLamports: String(peak),
    transactionFeesIncluded: false,
    note: "Rent only, not a total fee quote. Buffer rent is included conservatively until recovery/closure is verified. Deployment signing method is still required.",
    mainnetFundingEnabled: false,
  };
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const binaryPath = process.argv[2];
  if (!binaryPath) {
    console.error("Provide the verified mainnet .so build path.");
    process.exitCode = 1;
  } else
    Promise.all([
      readFile(resolve(binaryPath)),
      readFile(resolve(dirname(binaryPath), "vm-proof.json"), "utf8").then(JSON.parse),
    ])
      .then(([binary, evidence]) =>
        inspectMainnetBudget(
          readOnlyRpc(
            process.env.THESIS_ESCROW_MAINNET_RPC_URL ?? "https://api.mainnet-beta.solana.com",
          ),
          binary,
          evidence,
        ),
      )
      .then((result) => console.log(JSON.stringify(result, null, 2)))
      .catch(() => {
        console.error(
          "Mainnet inspection failed. Check the build, network and RPC access. No credentials printed or transaction sent.",
        );
        process.exitCode = 1;
      });
}
