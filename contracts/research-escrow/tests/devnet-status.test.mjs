import assert from "node:assert/strict";
import { test } from "node:test";
import { PublicKey } from "@solana/web3.js";
import { inspectDeployment, AUTHORITY, BUFFER } from "./devnet-status.mjs";
import { DEVNET_GENESIS, DEVNET_USDC, TOKEN_PROGRAM, UPGRADE_LOADER } from "./devnet-proof.mjs";
const binary = Buffer.from([0x7f, 0x45, 0x4c, 0x46, 1, 2]);
function fixture(buffer) {
  return async (method, args = []) => {
    if (method === "getGenesisHash") return DEVNET_GENESIS;
    if (method === "getBalance") return { value: 2935657720 };
    if (method === "getAccountInfo") {
      let value = null;
      if (args[0] === DEVNET_USDC) { const data = Buffer.alloc(82); data[44] = 6; data[45] = 1; value = { owner: TOKEN_PROGRAM, executable: false, data: [data.toString("base64"), "base64"] }; }
      if (args[0] === BUFFER) value = buffer;
      return { context: { slot: 100 }, value };
    }
    throw new Error("Unexpected RPC operation; status must be read-only.");
  };
}
function bufferAccount(code = binary) {
  const data = Buffer.alloc(37 + code.length); data.writeUInt32LE(1); data[4] = 1; new PublicKey(AUTHORITY).toBuffer().copy(data, 5); code.copy(data, 37);
  return { owner: UPGRADE_LOADER, executable: false, data: [data.toString("base64"), "base64"] };
}
test("missing program and buffer remain pending without authorizing funding", async () => {
  const r = await inspectDeployment(fixture(null), binary); assert.equal(r.status, "deployment-pending"); assert.equal(r.bufferExists, false); assert.equal(r.authorizesLiveFunding, false);
});
test("complete and partial buffers never count as deployed programs", async () => {
  for (const complete of [true, false]) { const r = await inspectDeployment(fixture(bufferAccount(complete ? binary : Buffer.alloc(binary.length))), binary); assert.equal(r.status, "deployment-pending"); assert.equal(r.bufferMatchesBinary, complete); assert.equal(r.bytecodeMatches, false); }
});
test("wrong buffer owner or authority is rejected before retry advice", async () => {
  const a = bufferAccount(); a.owner = TOKEN_PROGRAM; await assert.rejects(inspectDeployment(fixture(a), binary), /Invalid test upload buffer/);
  const b = bufferAccount(); const bytes = Buffer.from(b.data[0], "base64"); bytes[5] ^= 1; b.data[0] = bytes.toString("base64"); await assert.rejects(inspectDeployment(fixture(b), binary), /authority/);
});
