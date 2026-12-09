import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat, mkdir, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { Keypair } from "@solana/web3.js";
import { OWNER, prepareResearchMainnet } from "./prepare-research-mainnet.mjs";

test("offline setup keeps private keys separate from its public manifest and preserves roles", async () => {
  const parent = await mkdtemp(resolve(tmpdir(), "thesis-mainnet-test-"));
  try {
    const output = resolve(parent, "private");
    const manifest = await prepareResearchMainnet(output);
    assert.equal(manifest.payer, OWNER);
    assert.equal(manifest.upgradeAuthority, OWNER);
    assert.equal(manifest.reviewer, OWNER);
    assert.equal(manifest.treasury, OWNER);
    assert.equal(manifest.mainnetFundingEnabled, false);
    assert.equal(manifest.status, "prepared-not-deployed");
    assert.equal((await stat(output)).mode & 0o777, 0o700);
    for (const role of ["program", "buffer", "gateway"]) {
      const file = resolve(output, `${role}-keypair.json`);
      const secret = JSON.parse(await readFile(file, "utf8"));
      const key = Keypair.fromSecretKey(Uint8Array.from(secret));
      assert.equal(key.publicKey.toBase58(), manifest[role]);
      assert.equal((await stat(file)).mode & 0o777, 0o600);
      assert.equal(JSON.stringify(manifest).includes(JSON.stringify(secret)), false);
    }
    assert.equal(new Set([manifest.program, manifest.buffer, manifest.gateway, OWNER]).size, 4);
    assert.deepEqual(JSON.parse(await readFile(resolve(output, "public-manifest.json"))), manifest);
    await assert.rejects(prepareResearchMainnet(output));
    assert.deepEqual(JSON.parse(await readFile(resolve(output, "public-manifest.json"))), manifest);
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
});

test("rejects repository paths, including symlinks pointing back into the repository", async () => {
  const parent = await mkdtemp(resolve(tmpdir(), "thesis-mainnet-symlink-test-"));
  const repo = resolve(import.meta.dirname, "..");
  try {
    await assert.rejects(prepareResearchMainnet(resolve(repo, "private-mainnet-keys")));
    await symlink(repo, resolve(parent, "repo"), "dir");
    await assert.rejects(prepareResearchMainnet(resolve(parent, "repo/private-mainnet-keys")));
    await mkdir(resolve(parent, "existing"));
    await assert.rejects(prepareResearchMainnet(resolve(parent, "existing")));
    await assert.rejects(prepareResearchMainnet());
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
});
