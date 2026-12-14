import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { pathToFileURL } from "node:url";
import { PublicKey } from "@solana/web3.js";

export const manifest = JSON.parse(
  await readFile(resolve(import.meta.dirname, "../mainnet.public.json"), "utf8"),
);
export function describeMainnetBuild(binary, evidence, sourceCommit = null) {
  assert(binary.subarray(0, 4).equals(Buffer.from([0x7f, 0x45, 0x4c, 0x46])), "Expected SBF ELF");
  assert(
    evidence?.schema === "thesis-escrow-vm-proof-v1" && evidence.completed === true,
    "Completed VM evidence required",
  );
  assert.equal(evidence.network, "mainnet", "Mainnet VM evidence required");
  assert.equal(evidence.program, manifest.program, "VM program identity mismatch");
  assert.equal(evidence.usdcMint, manifest.usdcMint, "VM USDC mint mismatch");
  assert.equal(evidence.byteLength, binary.length, "VM binary length mismatch");
  assert.equal(
    evidence.sha256,
    createHash("sha256").update(binary).digest("hex"),
    "VM binary checksum mismatch",
  );
  assert.equal(manifest.mainnetFundingEnabled, false);
  const [programData] = PublicKey.findProgramAddressSync(
    [new PublicKey(manifest.program).toBuffer()],
    new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111"),
  );
  return {
    status: "built-not-deployed",
    feature: "mainnet",
    sourceCommit,
    program: manifest.program,
    programData: programData.toBase58(),
    usdcMint: manifest.usdcMint,
    byteLength: binary.length,
    sha256: createHash("sha256").update(binary).digest("hex"),
    mainnetFundingEnabled: false,
  };
}
export async function packageMainnetBuild(binaryPath, output) {
  const binary = await readFile(binaryPath);
  const evidence = JSON.parse(
    await readFile(resolve(dirname(binaryPath), "../mainnet-vm-proof.json"), "utf8"),
  );
  const description = describeMainnetBuild(binary, evidence, process.env.GITHUB_SHA ?? null);
  await mkdir(output, { recursive: true });
  await writeFile(resolve(output, "thesis_research_escrow.so"), binary);
  await writeFile(resolve(output, "vm-proof.json"), JSON.stringify(evidence, null, 2) + "\n");
  await writeFile(resolve(output, "build.json"), JSON.stringify(description, null, 2) + "\n");
  await writeFile(resolve(output, "mainnet.public.json"), JSON.stringify(manifest, null, 2) + "\n");
  return description;
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  packageMainnetBuild(
    resolve(import.meta.dirname, "../target/deploy/thesis_research_escrow.so"),
    resolve(process.argv[2] ?? "artifacts/research-mainnet"),
  )
    .then((value) => console.log(JSON.stringify(value, null, 2)))
    .catch((error) => {
      console.error("Mainnet artifact verification failed; no deployment performed.");
      if (error?.code === "ERR_ASSERTION") console.error(error.message);
      process.exitCode = 1;
    });
}
