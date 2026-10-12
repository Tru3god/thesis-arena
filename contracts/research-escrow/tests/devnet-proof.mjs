import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { PublicKey } from "@solana/web3.js";

export const DEVNET_GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
export const DEVNET_USDC = "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU";
export const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
export const UPGRADE_LOADER = "BPFLoaderUpgradeab1e11111111111111111111111";
const SYSTEM = "11111111111111111111111111111111";
const DEFAULT_RPC = "https://api.devnet.solana.com";
function assert(condition, message) {
  if (!condition) throw new Error(message);
}
function pubkey(value) {
  try {
    const parsed = new PublicKey(value);
    assert(parsed.toBase58() === value, "Invalid public address.");
    return parsed;
  } catch {
    throw new Error("Invalid public address.");
  }
}
function accountBytes(account) {
  assert(
    account && Array.isArray(account.data) && account.data[1] === "base64",
    "Missing or unsupported account data.",
  );
  return Buffer.from(account.data[0], "base64");
}
function amount(value) {
  assert(Number.isSafeInteger(value) && value >= 0, "RPC returned an invalid lamport amount.");
  return BigInt(value);
}
export function rpcClient(endpoint = DEFAULT_RPC, fetcher = fetch) {
  let url;
  try {
    url = new URL(endpoint);
  } catch {
    throw new Error("Invalid devnet RPC configuration.");
  }
  assert(
    url.protocol === "https:" && !url.username && !url.password && !url.hash,
    "Use an HTTPS devnet RPC without embedded login credentials.",
  );
  return async (method, params = []) => {
    let response;
    try {
      response = await fetcher(url.toString(), {
        method: "POST",
        redirect: "manual",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        signal: AbortSignal.timeout(20000),
      });
    } catch {
      throw new Error("Could not reach the devnet RPC. Check connectivity and retry.");
    }
    assert(response.status !== 429, "Devnet RPC rate limit reached. Wait before retrying.");
    assert(response.ok, "Devnet RPC request failed. No network action was taken.");
    let payload;
    try {
      payload = await response.json();
    } catch {
      throw new Error("Invalid response from devnet RPC.");
    }
    assert(
      !payload.error && Object.hasOwn(payload, "result"),
      "Devnet RPC could not complete the requested read.",
    );
    return payload.result;
  };
}
export async function assertDevnet(rpc) {
  assert(
    (await rpc("getGenesisHash")) === DEVNET_GENESIS,
    "This RPC is not Solana devnet. Refusing to continue.",
  );
  const mint = await rpc("getAccountInfo", [
    DEVNET_USDC,
    { encoding: "base64", commitment: "finalized" },
  ]);
  const data = accountBytes(mint.value);
  assert(
    mint.value.owner === TOKEN_PROGRAM &&
      !mint.value.executable &&
      data.length === 82 &&
      data[44] === 6 &&
      data[45] === 1,
    "The approved devnet USDC mint is missing or does not match classic 6-decimal USDC.",
  );
  return { genesis: DEVNET_GENESIS, mint: DEVNET_USDC, slot: mint.context.slot };
}
export async function preflight(rpc, deployer, binary) {
  pubkey(deployer);
  const network = await assertDevnet(rpc);
  assert(
    binary.length > 0 && binary.subarray(0, 4).equals(Buffer.from([0x7f, 0x45, 0x4c, 0x46])),
    "Build the escrow SBF ELF before preflight.",
  );
  const [balance, programRent, bufferRent, addressRent] = await Promise.all([
    rpc("getBalance", [deployer, { commitment: "finalized" }]),
    rpc("getMinimumBalanceForRentExemption", [binary.length + 45, { commitment: "finalized" }]),
    rpc("getMinimumBalanceForRentExemption", [binary.length + 37, { commitment: "finalized" }]),
    rpc("getMinimumBalanceForRentExemption", [36, { commitment: "finalized" }]),
  ]);
  const available = amount(balance.value);
  const minimum = amount(programRent) + amount(bufferRent) + amount(addressRent) + 200000000n;
  return {
    network: "devnet",
    ...network,
    deployer,
    binarySha256: createHash("sha256").update(binary).digest("hex"),
    binaryBytes: binary.length,
    balanceLamports: available.toString(),
    estimatedRequiredLamports: minimum.toString(),
    shortfallLamports: (minimum > available ? minimum - available : 0n).toString(),
    testSolReady: available >= minimum,
    programDeploymentChecked: false,
    authorizesLiveFunding: false,
  };
}
export async function verifyProgram(rpc, programId, binary, expectedAuthority) {
  const programKey = pubkey(programId);
  if (expectedAuthority) pubkey(expectedAuthority);
  const network = await assertDevnet(rpc);
  const program = await rpc("getAccountInfo", [
    programId,
    { encoding: "base64", commitment: "finalized" },
  ]);
  const data = accountBytes(program.value);
  assert(
    program.value.executable &&
      program.value.owner === UPGRADE_LOADER &&
      data.length === 36 &&
      data.readUInt32LE(0) === 2,
    "This address is not the expected loader-v3 program.",
  );
  const recordedData = new PublicKey(data.subarray(4, 36));
  const [derivedData] = PublicKey.findProgramAddressSync(
    [programKey.toBuffer()],
    new PublicKey(UPGRADE_LOADER),
  );
  assert(
    recordedData.equals(derivedData),
    "ProgramData address does not match the canonical deployment.",
  );
  const record = await rpc("getAccountInfo", [
    recordedData.toBase58(),
    { encoding: "base64", commitment: "finalized", minContextSlot: program.context.slot },
  ]);
  const deployed = accountBytes(record.value);
  assert(
    record.value.owner === UPGRADE_LOADER &&
      !record.value.executable &&
      deployed.length >= 45 + binary.length &&
      deployed.readUInt32LE(0) === 3,
    "Invalid or incomplete ProgramData account.",
  );
  assert(deployed[12] === 0 || deployed[12] === 1, "Invalid upgrade authority encoding.");
  const authority = deployed[12] === 1 ? new PublicKey(deployed.subarray(13, 45)).toBase58() : null;
  if (expectedAuthority)
    assert(
      authority === expectedAuthority,
      "Upgrade authority does not match the expected test deployer.",
    );
  assert(
    deployed.subarray(45, 45 + binary.length).equals(binary) &&
      deployed.subarray(45 + binary.length).every((byte) => byte === 0),
    "Deployed bytecode does not match the local SBF artifact.",
  );
  const [configAddress] = PublicKey.findProgramAddressSync([Buffer.from("config")], programKey);
  const config = await rpc("getAccountInfo", [
    configAddress.toBase58(),
    { encoding: "base64", commitment: "finalized", minContextSlot: record.context.slot },
  ]);
  let configuration = null;
  if (config.value) {
    const fields = accountBytes(config.value);
    assert(
      config.value.owner === programId &&
        !config.value.executable &&
        fields.length === 137 &&
        fields
          .subarray(0, 8)
          .equals(createHash("sha256").update("account:Config").digest().subarray(0, 8)),
      "Invalid escrow configuration account.",
    );
    const keys = [8, 40, 72, 104].map((offset) =>
      new PublicKey(fields.subarray(offset, offset + 32)).toBase58(),
    );
    assert(
      keys[3] === DEVNET_USDC && keys.slice(0, 3).every((key) => key !== SYSTEM),
      "Escrow config has the wrong mint or an empty authority.",
    );
    const [, bump] = PublicKey.findProgramAddressSync([Buffer.from("config")], programKey);
    assert(fields[136] === bump, "Escrow configuration has the wrong PDA bump.");
    configuration = { reviewer: keys[0], gateway: keys[1], treasury: keys[2], mint: keys[3] };
  }
  return {
    network: "devnet",
    ...network,
    programId,
    programData: recordedData.toBase58(),
    upgradeAuthority: authority,
    lastDeploySlot: deployed.readBigUInt64LE(4).toString(),
    binarySha256: createHash("sha256").update(binary).digest("hex"),
    bytecodeMatches: true,
    configAddress: configAddress.toBase58(),
    configuration,
    authorizesLiveFunding: false,
  };
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  const options = {};
  for (let index = 0; index < args.length; index += 2) {
    assert(
      args[index].startsWith("--") && args[index + 1],
      "Use named public-address and binary-path arguments.",
    );
    options[args[index].slice(2)] = args[index + 1];
  }
  assert(command === "preflight" || command === "verify", "Use preflight or verify.");
  const binary = await readFile(
    resolve(
      options.binary ?? resolve(import.meta.dirname, "../target/deploy/thesis_research_escrow.so"),
    ),
  );
  const rpc = rpcClient(process.env.THESIS_ESCROW_DEVNET_RPC_URL);
  let result;
  if (command === "preflight") {
    assert(options.deployer, "Provide --deployer with a public test address.");
    result = await preflight(rpc, options.deployer, binary);
  } else {
    assert(options.program, "Provide --program with a public program address.");
    result = await verifyProgram(rpc, options.program, binary, options.authority);
  }
  console.log(JSON.stringify(result, null, 2));
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : "Devnet verification failed.");
    process.exitCode = 1;
  });
}
