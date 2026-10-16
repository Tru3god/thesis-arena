import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, access, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

test('rejects a corrupted cached tool archive before extraction or PATH registration', async () => {
 const root=await mkdtemp(join(tmpdir(),'thesis-tools-test-'));
 try {
  await writeFile(join(root,'thesis-solana-v4.1.2.tar.bz2'),'untrusted replacement');
  const pathFile=join(root,'github-path');
  const script=fileURLToPath(new URL('../scripts/install-solana-tools.sh',import.meta.url));
  const result=spawnSync('bash',[script],{env:{...process.env,RUNNER_TEMP:root,GITHUB_PATH:pathFile},encoding:'utf8',timeout:10000});
  assert.notEqual(result.status,0);
  assert.match(result.stderr,/checksum did NOT match/);
  await assert.rejects(access(join(root,'thesis-solana-v4.1.2')));
  await assert.rejects(access(pathFile));
 } finally {await rm(root,{recursive:true,force:true});}
});
