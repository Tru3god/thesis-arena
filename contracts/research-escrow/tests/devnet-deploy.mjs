import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, writeFile, rm, appendFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import bs58 from "bs58";
import { Keypair, PublicKey, Transaction, TransactionInstruction, SystemProgram } from "@solana/web3.js";
import { rpcClient, DEVNET_USDC, UPGRADE_LOADER } from "./devnet-proof.mjs";
import { inspectDeployment, PROGRAM, BUFFER, AUTHORITY } from "./devnet-status.mjs";

export const ROLES = Object.freeze({
  reviewer: "Agh2g9CxvFqVnoBkqA9ZgNWRHsUWJmKJkd8JQZfpM3y9",
  gateway: "8cZeGKCLtf4gcwozRr4Fnku5nyBSBhjUwG78NzjUkr1r",
  treasury: "2R7orqQFKWQoxj8QdE4oksdA2SxRZazyCjKobjTBYg8X",
});
const EXPECTED = { authority: AUTHORITY, program: PROGRAM, buffer: BUFFER };
export function decodeSigner(bytes, expectedPublicKey) {
  if (!Array.isArray(bytes) || bytes.length !== 64 || !bytes.every(n => Number.isInteger(n) && n >= 0 && n <= 255)) throw new Error("Invalid disposable test signer encoding.");
  let key;
  try { key = Keypair.fromSecretKey(Uint8Array.from(bytes)); } catch { throw new Error("Invalid disposable test signer."); }
  if (key.publicKey.toBase58() !== expectedPublicKey) throw new Error("Signer does not match the pinned disposable devnet identity.");
  return key;
}
export function decodeBundle(value) {
  let bundle;
  try { bundle = JSON.parse(value); } catch { throw new Error("Invalid disposable test signer bundle."); }
  if (!bundle || Array.isArray(bundle) || Object.keys(bundle).sort().join() !== "authority,buffer,program") throw new Error("Supply exactly the three disposable deployment signers.");
  return Object.fromEntries(Object.entries(EXPECTED).map(([name, pub]) => [name, decodeSigner(bundle[name], pub)]));
}
export function assertRoles(configuration) {
  if (!configuration || configuration.mint !== DEVNET_USDC || Object.entries(ROLES).some(([name, pub]) => configuration[name] !== pub)) throw new Error("Configuration does not match the intended disposable devnet roles.");
}
export async function withSignerFiles(keys, action, temporaryRoot = tmpdir()) {
  const dir = await mkdtemp(join(temporaryRoot, "thesis-devnet-deploy-"));
  const paths = {};
  try {
    for (const name of Object.keys(EXPECTED)) {
      paths[name] = join(dir, name + ".json");
      await writeFile(paths[name], JSON.stringify([...keys[name].secretKey]), { mode: 0o600, flag: "wx" });
    }
    return await action(paths);
  } finally { await rm(dir, { recursive: true, force: true }); }
}
export function deployArgs(endpoint, paths, binaryPath, binaryLength) {
  return ["program", "deploy", "--url", endpoint, "--keypair", paths.authority, "--fee-payer", paths.authority, "--upgrade-authority", paths.authority, "--program-id", paths.program, "--buffer", paths.buffer, "--max-len", String(binaryLength), "--commitment", "finalized", "--use-rpc", "--max-sign-attempts", "5", "--output", "json", binaryPath];
}
export function runDeployment(args, launcher = spawn, limitMs = 10 * 60 * 1000) {
  return new Promise((resolvePromise, reject) => {
    // No raw CLI output: errors can contain endpoint credentials or mnemonic recovery instructions.
    const child = launcher("solana", args, { stdio: ["ignore", "pipe", "pipe"], env: { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR } });
    child.stdout?.on("data", () => {});
    child.stderr?.on("data", () => {});
    let timedOut = false;
    let hardKill;
    const timer = setTimeout(() => { timedOut = true; child.kill("SIGTERM"); hardKill = setTimeout(() => child.kill("SIGKILL"), 5000); }, limitMs);
    const clean = () => { clearTimeout(timer); clearTimeout(hardKill); };
    child.on("error", () => { clean(); reject(new Error("Solana deployment CLI is unavailable. No completion is claimed.")); });
    child.on("close", code => {
      clean();
      if (code === 0 && !timedOut) resolvePromise();
      else reject(new Error("Devnet deployment did not complete successfully. Inspect the existing buffer and program before retrying."));
    });
  });
}
export function bootstrapInstruction() {
  const program = new PublicKey(PROGRAM);
  const [programData] = PublicKey.findProgramAddressSync([program.toBuffer()], new PublicKey(UPGRADE_LOADER));
  const [config] = PublicKey.findProgramAddressSync([Buffer.from("config")], program);
  const data = Buffer.concat([createHash("sha256").update("global:initialize_config").digest().subarray(0, 8), ...Object.values(ROLES).map(pub => new PublicKey(pub).toBuffer())]);
  const keys = [
    { pubkey: new PublicKey(AUTHORITY), isSigner: true, isWritable: true },
    { pubkey: program, isSigner: false, isWritable: false },
    { pubkey: programData, isSigner: false, isWritable: false },
    { pubkey: config, isSigner: false, isWritable: true },
    { pubkey: new PublicKey(DEVNET_USDC), isSigner: false, isWritable: false },
    { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
  ];
  return new TransactionInstruction({ programId: program, keys, data });
}
export async function bootstrap(rpc, authority, sleep = ms => new Promise(r => setTimeout(r, ms))) {
  const block = await rpc("getLatestBlockhash", [{ commitment: "finalized" }]);
  const tx = new Transaction({ feePayer: authority.publicKey, recentBlockhash: block.value.blockhash }).add(bootstrapInstruction());
  tx.sign(authority);
  const simulation = await rpc("simulateTransaction", [tx.serialize().toString("base64"), { encoding: "base64", sigVerify: true, commitment: "finalized" }]);
  if (simulation.value.err) throw new Error("Configuration initialization simulation failed; no bootstrap transaction submitted.");
  const signature = await rpc("sendTransaction", [tx.serialize().toString("base64"), { encoding: "base64", skipPreflight: false, preflightCommitment: "finalized", maxRetries: 3 }]);
  const expectedSignature = bs58.encode(tx.signature);
  if (signature !== expectedSignature) throw new Error("Bootstrap RPC returned an unexpected signature.");
  console.log(JSON.stringify({ bootstrapSubmitted: signature }));
  for (let attempt = 0; attempt < 30; attempt++) {
    const status = await rpc("getSignatureStatuses", [[signature], { searchTransactionHistory: true }]);
    const record = status.value[0];
    if (record?.err) throw new Error("Configuration initialization transaction failed.");
    if (record?.confirmationStatus === "finalized") return signature;
    await sleep(3000);
  }
  throw new Error("Bootstrap finalization remains unconfirmed. Inspect the submitted signature before retrying.");
}
export async function deployAndInitialize({ rpc, binary, keys, binaryPath, endpoint, deploy = runDeployment, initialize = bootstrap, inspect = inspectDeployment }) {
  if (!binary.subarray(0, 4).equals(Buffer.from([0x7f, 0x45, 0x4c, 0x46]))) throw new Error("Build the devnet SBF ELF first.");
  let status = await inspect(rpc, binary); // Includes canonical devnet/mint and existing account validation.
  if (status.status === "deployed-and-configured") { assertRoles(status.configuration); return status; }
  if (status.status === "deployment-pending") {
    if (!status.bufferExists) throw new Error("Expected existing upload buffer is missing. Refusing to allocate a new buffer.");
    const rent = await rpc("getMinimumBalanceForRentExemption", [binary.length + 45]);
    const addressRent = await rpc("getMinimumBalanceForRentExemption", [36]);
    if (![rent, addressRent].every(n => Number.isSafeInteger(n) && n >= 0)) throw new Error("Invalid RPC rent estimate.");
    if (BigInt(status.balanceLamports) < BigInt(rent) + BigInt(addressRent) + 200000000n) throw new Error("Insufficient remaining test SOL for deployment and reserve.");
    await withSignerFiles(keys, paths => deploy(deployArgs(endpoint, paths, binaryPath, binary.length)));
    status = await inspect(rpc, binary);
    if (status.status === "deployment-pending") throw new Error("Deployment remains unconfirmed; bootstrap was not attempted.");
  }
  if (status.status === "deployed-bootstrap-pending") {
    await initialize(rpc, keys.authority);
    status = await inspect(rpc, binary);
  }
  if (status.status !== "deployed-and-configured") throw new Error("Configuration is not finalized; no completion claimed.");
  assertRoles(status.configuration);
  return status;
}
async function main() {
  if (process.env.GITHUB_ACTIONS === "true" && (process.env.GITHUB_EVENT_NAME !== "workflow_dispatch" || process.env.GITHUB_REF !== "refs/heads/main")) throw new Error("Deployment is restricted to manual runs on main.");
  if (process.env.THESIS_ESCROW_DEVNET_CONFIRM !== "DEPLOY_DEVNET_ESCROW") throw new Error("Explicit disposable devnet deployment acknowledgement required.");
  const endpoint = process.env.THESIS_ESCROW_DEVNET_RPC_URL;
  if (!endpoint) throw new Error("Configure the private devnet RPC secret.");
  const rpc = rpcClient(endpoint);
  const keys = decodeBundle(process.env.THESIS_ESCROW_DEVNET_SIGNERS_JSON);
  const binaryPath = resolve(import.meta.dirname, "../target/deploy/thesis_research_escrow.so");
  const binary = await readFile(binaryPath);
  const source = await readFile(resolve(import.meta.dirname, "../programs/thesis-research-escrow/src/lib.rs"), "utf8");
  if (!source.includes(`declare_id!("${PROGRAM}")`)) throw new Error("Source program identity does not match the pinned test deployment.");
  const status = await deployAndInitialize({ rpc, binary, keys, binaryPath, endpoint });
  console.log(JSON.stringify(status, null, 2));
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, `## Disposable devnet deployment\n\nStatus: **${status.status}**\n\nProgram: \`${PROGRAM}\`\n\nBytecode and pinned configuration roles verified at finalized commitment. This is test infrastructure only; no test-USDC settlement is claimed and live funding remains disabled.\n`);
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main().catch(() => { console.error("Disposable devnet deployment did not finish verification. Check the configured test secrets and inspect the existing program/buffer before retrying. No production readiness or settlement is claimed."); process.exitCode = 1; });
}
