import { mkdir, realpath, writeFile, rm } from "node:fs/promises";
import { resolve, dirname, basename, relative, isAbsolute } from "node:path";
import { pathToFileURL } from "node:url";
import { Keypair, PublicKey } from "@solana/web3.js";

export const OWNER = "7Zc3zMPHM2poKCosBLGbKiXTtdpZ1r5dVhyy5iBe16ZL";
const repository = resolve(import.meta.dirname, "..");
const inside = (root, path) => {
  const rel = relative(root, path);
  return !rel || (!rel.startsWith("../") && rel !== ".." && !isAbsolute(rel));
};

/** Offline preparation only: no RPC, wallet import, signing or transaction submission. */
export async function prepareResearchMainnet(destination) {
  if (!destination) throw new Error("Choose a new private directory outside the repository.");
  const root = await realpath(repository);
  const output = resolve(destination);
  const parent = await realpath(dirname(output));
  const target = resolve(parent, basename(output));
  if (inside(root, target)) throw new Error("Key files must remain outside the repository.");
  const owner = new PublicKey(OWNER);
  if (!PublicKey.isOnCurve(owner.toBytes())) throw new Error("Invalid deployment wallet.");
  // Non-recursive/exclusive directory creation also refuses existing directories and symlinks.
  await mkdir(target, { mode: 0o700 });
  try {
    const keys = {
      program: Keypair.generate(),
      buffer: Keypair.generate(),
      gateway: Keypair.generate(),
    };
    for (const [role, key] of Object.entries(keys))
      await writeFile(resolve(target, `${role}-keypair.json`), JSON.stringify([...key.secretKey]), {
        mode: 0o600,
        flag: "wx",
      });
    const manifest = {
      schema: "thesis-research-mainnet-setup-v1",
      status: "prepared-not-deployed",
      network: "solana-mainnet",
      payer: OWNER,
      upgradeAuthority: OWNER,
      reviewer: OWNER,
      treasury: OWNER,
      program: keys.program.publicKey.toBase58(),
      buffer: keys.buffer.publicKey.toBase58(),
      gateway: keys.gateway.publicKey.toBase58(),
      usdcMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
      mainnetFundingEnabled: false,
    };
    await writeFile(
      resolve(target, "public-manifest.json"),
      JSON.stringify(manifest, null, 2) + "\n",
      {
        mode: 0o600,
        flag: "wx",
      },
    );
    return manifest;
  } catch {
    await rm(target, { recursive: true, force: true });
    throw new Error(
      "Preparation failed. No key material was printed; the new directory was removed.",
    );
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  prepareResearchMainnet(process.argv[2])
    .then((manifest) => console.log(JSON.stringify(manifest, null, 2)))
    .catch(() => {
      console.error(
        "Could not prepare mainnet keys. Use a new directory with an existing parent outside the repository. No credentials printed.",
      );
      process.exitCode = 1;
    });
}
