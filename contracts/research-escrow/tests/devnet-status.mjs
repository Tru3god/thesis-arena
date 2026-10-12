import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { PublicKey } from "@solana/web3.js";
import { rpcClient, assertDevnet, verifyProgram, UPGRADE_LOADER } from "./devnet-proof.mjs";
export const PROGRAM = "AoMXoorC6VgFDZPCKpDw4BCnPVm4Kj2xqbWy3DYNfBJ1";
export const BUFFER = "8knw8X92mvJwJ4two5vg8r5aVk6BtCgakoepaqWirn3V";
export const AUTHORITY = "68KmD6RMY5BVehCFxzM9A31V7HQeKu284LWMsx5vteDS";
export async function inspectDeployment(rpc, binary) {
  const network = await assertDevnet(rpc);
  const options = { encoding: "base64", commitment: "finalized", minContextSlot: network.slot };
  const program = await rpc("getAccountInfo", [PROGRAM, options]);
  const balance = await rpc("getBalance", [AUTHORITY, { commitment: "finalized", minContextSlot: network.slot }]);
  if (!Number.isSafeInteger(balance.value) || balance.value < 0) throw new Error("Invalid deployer balance.");
  const base = { ...network, network: "devnet", deployer: AUTHORITY, balanceLamports: String(balance.value), authorizesLiveFunding: false };
  if (program.value) {
    const proof = await verifyProgram(rpc, PROGRAM, binary, AUTHORITY);
    return { ...base, ...proof, status: proof.configuration ? "deployed-and-configured" : "deployed-bootstrap-pending" };
  }
  const buffer = await rpc("getAccountInfo", [BUFFER, options]);
  let bufferMatchesBinary = false;
  if (buffer.value) {
    const a = buffer.value;
    if (a.owner !== UPGRADE_LOADER || a.executable || !Array.isArray(a.data) || a.data[1] !== "base64") throw new Error("Invalid test upload buffer.");
    const bytes = Buffer.from(a.data[0], "base64");
    if (bytes.length !== 37 + binary.length || bytes.readUInt32LE(0) !== 1 || bytes[4] !== 1 || !bytes.subarray(5, 37).equals(new PublicKey(AUTHORITY).toBuffer())) throw new Error("Upload buffer size or authority does not match the test deployment.");
    bufferMatchesBinary = bytes.subarray(37).equals(binary);
  }
  return { ...base, programId: PROGRAM, status: "deployment-pending", bufferAddress: BUFFER, bufferExists: !!buffer.value, bufferMatchesBinary, bytecodeMatches: false, configuration: null };
}
async function main() {
  if (!process.env.THESIS_ESCROW_DEVNET_RPC_URL) throw new Error("Set the THESIS_ESCROW_DEVNET_RPC_URL repository secret before running this check.");
  const binary = await readFile(resolve(import.meta.dirname, "../target/deploy/thesis_research_escrow.so"));
  const result = await inspectDeployment(rpcClient(process.env.THESIS_ESCROW_DEVNET_RPC_URL), binary);
  console.log(JSON.stringify(result, null, 2));
  if (process.env.GITHUB_STEP_SUMMARY) {
    const { appendFile } = await import("node:fs/promises");
    await appendFile(process.env.GITHUB_STEP_SUMMARY, `## Devnet inspection\n\nStatus: **${result.status}**\n\nProgram: \`${PROGRAM}\`\n\nNo signing or transfers performed. Live funding remains disabled. A successful inspection is not a successful deployment or settlement.\n`);
  }
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main().catch(() => { console.error("Devnet inspection failed. Check the repository secret, RPC availability and test account configuration. No signing or transfer was performed."); process.exitCode = 1; });
}
