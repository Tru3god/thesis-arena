import assert from "node:assert/strict";
import { test } from "node:test";
import { EventEmitter } from "node:events";
import { mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Keypair, PublicKey } from "@solana/web3.js";
import { decodeSigner, decodeBundle, withSignerFiles, deployArgs, runDeployment, bootstrapInstruction, deployAndInitialize, assertRoles, ROLES } from "./devnet-deploy.mjs";
import { DEVNET_USDC, UPGRADE_LOADER } from "./devnet-proof.mjs";
import { PROGRAM, AUTHORITY } from "./devnet-status.mjs";
const binary = Buffer.from([0x7f, 0x45, 0x4c, 0x46, 1]);
const configuration = { ...ROLES, mint: DEVNET_USDC };
const keys = () => Object.fromEntries(["authority", "program", "buffer"].map(n => [n, Keypair.generate()]));
const complete = { status: "deployed-and-configured", configuration, authorizesLiveFunding: false };
const pending = { status: "deployment-pending", bufferExists: true, balanceLamports: "2935557720" };
function harness(states) {
  const calls = [];
  return { calls, options: { rpc: async (method) => { calls.push(method); assert.equal(method, "getMinimumBalanceForRentExemption"); return 1000; }, binary, keys: keys(), binaryPath: "/tmp/test.so", endpoint: "https://rpc.invalid/?api-key=private", inspect: async () => { calls.push("inspect"); return states.shift(); }, deploy: async () => { calls.push("deploy"); }, initialize: async () => { calls.push("initialize"); } } };
}
test("signer decoding validates secret/public consistency and pinned identity", () => {
  const k = Keypair.generate(); assert.equal(decodeSigner([...k.secretKey], k.publicKey.toBase58()).publicKey.toBase58(), k.publicKey.toBase58());
  assert.throws(() => decodeSigner([...k.secretKey], PROGRAM), /pinned/);
  const forged = [...k.secretKey]; forged[63] ^= 1; assert.throws(() => decodeSigner(forged, k.publicKey.toBase58()), /Invalid/);
  assert.throws(() => decodeSigner(Array(64).fill(256), PROGRAM), /encoding/);
});
test("bundle rejects missing, extra and non-test credentials", () => {
  for (const x of [undefined, "not-json", "null", "[]", "{}", '{"authority":[],"program":[],"buffer":[],"other":[]}']) assert.throws(() => decodeBundle(x));
  const k = keys(); assert.throws(() => decodeBundle(JSON.stringify(Object.fromEntries(Object.entries(k).map(([n,v]) => [n,[...v.secretKey]])))), /pinned/);
});
test("temporary signer files are private and removed on failure", async () => {
  const root = await mkdtemp(join(tmpdir(), "thesis-private-test-"));
  try { await assert.rejects(withSignerFiles(keys(), async paths => { for (const p of Object.values(paths)) assert.equal((await stat(p)).mode & 0o777, 0o600); assert.equal((await stat(join(Object.values(paths)[0], ".."))).mode & 0o777, 0o700); throw new Error("fake failure"); }, root), /fake failure/); assert.deepEqual(await readdir(root), []); } finally { await rm(root, {recursive:true,force:true}); }
});
test("CLI binds the existing buffer and authority without finalizing upgrade authority", () => {
  const a = deployArgs("https://rpc.invalid", {authority:"a",program:"p",buffer:"b"}, "test.so", 406168); assert.equal(a[a.indexOf("--buffer")+1], "b"); assert.equal(a[a.indexOf("--upgrade-authority")+1], "a"); assert.equal(a.includes("--final"), false); assert.equal(a[a.indexOf("--max-sign-attempts")+1], "5");
});
test("bootstrap is pinned to canonical programdata, config, mint and roles", () => {
  const ix = bootstrapInstruction(); assert.equal(ix.programId.toBase58(), PROGRAM); assert.equal(ix.keys[0].pubkey.toBase58(), AUTHORITY); assert.equal(ix.keys.filter(x=>x.isSigner).length,1); assert.equal(ix.keys[4].pubkey.toBase58(),DEVNET_USDC);
  const pd=PublicKey.findProgramAddressSync([new PublicKey(PROGRAM).toBuffer()],new PublicKey(UPGRADE_LOADER))[0]; assert.equal(ix.keys[2].pubkey.toBase58(),pd.toBase58()); assert.equal(ix.data.length,104); for(const [i,pub]of Object.values(ROLES).entries()) assert.ok(ix.data.subarray(8+i*32,40+i*32).equals(new PublicKey(pub).toBuffer()));
});
test("verified configured deployment performs no writes", async () => {
  const h=harness([complete]); const r=await deployAndInitialize(h.options); assert.equal(r.authorizesLiveFunding,false); assert.deepEqual(h.calls,["inspect"]);
});
test("wrong network or existing roles prevent signing", async () => {
  const h=harness([]); h.options.inspect=async()=>{throw new Error("not devnet");}; await assert.rejects(deployAndInitialize(h.options),/not devnet/); assert.deepEqual(h.calls,[]);
  const g=harness([{...complete,configuration:{...configuration,treasury:PROGRAM}}]); await assert.rejects(deployAndInitialize(g.options),/roles/); assert.deepEqual(g.calls,["inspect"]);
});
test("missing buffer or insufficient funds stops before deployment", async () => {
  for(const state of [{...pending,bufferExists:false},{...pending,balanceLamports:"0"}]){const h=harness([state]);await assert.rejects(deployAndInitialize(h.options));assert.equal(h.calls.includes("deploy"),false);assert.equal(h.calls.includes("initialize"),false);}
});
test("partial existing buffer resumes and bootstraps only after code verification", async () => {
  const h=harness([pending,{status:"deployed-bootstrap-pending"},complete]);await deployAndInitialize(h.options);assert.deepEqual(h.calls,["inspect","getMinimumBalanceForRentExemption","getMinimumBalanceForRentExemption","deploy","inspect","initialize","inspect"]);
});
test("deployment failure or unconfirmed result prevents bootstrap", async () => {
  const h=harness([pending]);h.options.deploy=async()=>{throw new Error("failed");};await assert.rejects(deployAndInitialize(h.options),/failed/);assert.equal(h.calls.includes("initialize"),false);
  const g=harness([pending,pending]);await assert.rejects(deployAndInitialize(g.options),/unconfirmed/);assert.equal(g.calls.includes("initialize"),false);
});
test("deployed program skips CLI and initializes missing config only", async () => {
  const h=harness([{status:"deployed-bootstrap-pending"},complete]);await deployAndInitialize(h.options);assert.deepEqual(h.calls,["inspect","initialize","inspect"]);
  assert.throws(()=>assertRoles({...configuration,mint:PROGRAM}),/roles/);
});
test("raw CLI errors never escape sanitized deployment result", async () => {
  const launch=()=>{const child=new EventEmitter();child.stdout=new EventEmitter();child.stderr=new EventEmitter();child.kill=()=>{};queueMicrotask(()=>{child.stderr.emit("data",Buffer.from("private endpoint and mnemonic"));child.emit("close",1);});return child;};await assert.rejects(runDeployment([],launch),e=>!e.message.includes("mnemonic")&&e.message.includes("did not complete"));
});
