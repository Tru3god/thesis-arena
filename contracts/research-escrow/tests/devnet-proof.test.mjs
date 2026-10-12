import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import { PublicKey } from "@solana/web3.js";
import {
  DEVNET_GENESIS,
  DEVNET_USDC,
  TOKEN_PROGRAM,
  UPGRADE_LOADER,
  rpcClient,
  assertDevnet,
  preflight,
  verifyProgram,
} from "./devnet-proof.mjs";
const program = "3TkDaU3iSm5FHRYdTDimQZgGBu9JRTo1eC9NsDsf1n3t";
const authority = "68KmD6RMY5BVehCFxzM9A31V7HQeKu284LWMsx5vteDS";
const binary = Buffer.from([0x7f, 0x45, 0x4c, 0x46, 1, 2, 3]);
const account = (owner, data, executable = false) => ({
  context: { slot: 100 },
  value: { owner, data: [data.toString("base64"), "base64"], executable },
});
function fixture() {
  const [dataKey] = PublicKey.findProgramAddressSync(
    [new PublicKey(program).toBuffer()],
    new PublicKey(UPGRADE_LOADER),
  );
  const [config, bump] = PublicKey.findProgramAddressSync(
    [Buffer.from("config")],
    new PublicKey(program),
  );
  const programBytes = Buffer.alloc(36);
  programBytes.writeUInt32LE(2);
  dataKey.toBuffer().copy(programBytes, 4);
  const code = Buffer.alloc(45 + binary.length);
  code.writeUInt32LE(3);
  code.writeBigUInt64LE(99n, 4);
  code[12] = 1;
  new PublicKey(authority).toBuffer().copy(code, 13);
  binary.copy(code, 45);
  const configBytes = Buffer.alloc(137);
  createHash("sha256").update("account:Config").digest().subarray(0, 8).copy(configBytes);
  for (const start of [8, 40, 72]) new PublicKey(authority).toBuffer().copy(configBytes, start);
  new PublicKey(DEVNET_USDC).toBuffer().copy(configBytes, 104);
  configBytes[136] = bump;
  const mint = Buffer.alloc(82);
  mint[44] = 6;
  mint[45] = 1;
  const values = new Map([
    [DEVNET_USDC, account(TOKEN_PROGRAM, mint)],
    [program, account(UPGRADE_LOADER, programBytes, true)],
    [dataKey.toBase58(), account(UPGRADE_LOADER, code)],
    [config.toBase58(), account(program, configBytes)],
  ]);
  const rpc = async (method, args = []) => {
    if (method === "getGenesisHash") return DEVNET_GENESIS;
    if (method === "getBalance") return { value: 0 };
    if (method === "getMinimumBalanceForRentExemption") return 1000;
    if (method === "getAccountInfo")
      return values.get(args[0]) ?? { context: { slot: 100 }, value: null };
    throw new Error("Unexpected read");
  };
  return { rpc, values, dataKey, config };
}
test("refuses mainnet before any further read", async () => {
  let calls = 0;
  await assert.rejects(
    assertDevnet(async () => {
      calls++;
      return "mainnet";
    }),
    /not Solana devnet/,
  );
  assert.equal(calls, 1);
});
test("refuses a substituted USDC mint owner or decimals", async () => {
  for (const field of ["owner", "decimals"]) {
    const f = fixture();
    const mint = f.values.get(DEVNET_USDC);
    if (field === "owner") mint.value.owner = program;
    else {
      const bytes = Buffer.from(mint.value.data[0], "base64");
      bytes[44] = 9;
      mint.value.data[0] = bytes.toString("base64");
    }
    await assert.rejects(assertDevnet(f.rpc), /approved devnet USDC/);
  }
});
test("preflight reports a funding shortfall without pretending deployment", async () => {
  const result = await preflight(fixture().rpc, authority, binary);
  assert.equal(result.testSolReady, false);
  assert.equal(result.programDeploymentChecked, false);
  assert.equal(result.authorizesLiveFunding, false);
  assert.equal(result.shortfallLamports, "200003000");
});
test("verifies matching bytecode, program owner, authority and config", async () => {
  const result = await verifyProgram(fixture().rpc, program, binary, authority);
  assert.equal(result.bytecodeMatches, true);
  assert.equal(result.configuration.mint, DEVNET_USDC);
  assert.equal(result.authorizesLiveFunding, false);
});
test("rejects altered deployment bytes or authority", async () => {
  const f = fixture();
  await assert.rejects(
    verifyProgram(f.rpc, program, Buffer.from([...binary, 4]), authority),
    /incomplete ProgramData/,
  );
  await assert.rejects(verifyProgram(f.rpc, program, binary, program), /authority does not match/);
});
test("rejects a forged program pointer or configuration mint", async () => {
  const f = fixture();
  f.values.get(program).value.data[0] = Buffer.alloc(36).toString("base64");
  await assert.rejects(verifyProgram(f.rpc, program, binary, authority), /loader-v3/);
  const g = fixture();
  const config = Buffer.from(g.values.get(g.config.toBase58()).value.data[0], "base64");
  new PublicKey(program).toBuffer().copy(config, 104);
  g.values.get(g.config.toBase58()).value.data[0] = config.toString("base64");
  await assert.rejects(verifyProgram(g.rpc, program, binary, authority), /wrong mint/);
});
test("allows uninitialized config but does not claim readiness", async () => {
  const f = fixture();
  f.values.delete(f.config.toBase58());
  assert.equal((await verifyProgram(f.rpc, program, binary, authority)).configuration, null);
});
test("RPC rejects redirects and never prints endpoint credentials or provider details", async () => {
  let options;
  const rpc = rpcClient("https://example.test/?api-key=private-test-marker", async (_, init) => {
    options = init;
    return { status: 302, ok: false };
  });
  await assert.rejects(
    rpc("getGenesisHash"),
    (error) => !error.message.includes("private-test-marker"),
  );
  assert.equal(options.redirect, "manual");
  await assert.rejects(
    rpcClient("https://example.test", async () => ({
      status: 200,
      ok: true,
      json: async () => ({ error: { message: "private-provider-payload" } }),
    }))("getGenesisHash"),
    (error) => !error.message.includes("private-provider-payload"),
  );
});
