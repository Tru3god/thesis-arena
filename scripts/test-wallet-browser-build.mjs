/** Exercise the actual compiled browser SDK without a global Node Buffer or real funds. */
import assert from "node:assert/strict";
import { readdir } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import path from "node:path";
import { Keypair, Transaction, SystemProgram } from "@solana/web3.js";
const payer = Keypair.generate(),
  recipient = Keypair.generate();
const transaction = new Transaction({
  feePayer: payer.publicKey,
  blockhash: recipient.publicKey.toBase58(),
  lastValidBlockHeight: 100,
}).add(
  SystemProgram.transfer({
    fromPubkey: payer.publicKey,
    toPubkey: recipient.publicKey,
    lamports: 1,
  }),
);
transaction.partialSign(payer);
const bytes = transaction.serialize();
const directory = path.resolve(".output/public/assets");
const filename = (await readdir(directory)).find(
  (name) => name.startsWith("index.browser.esm-") && name.endsWith(".js"),
);
assert(filename, "Compiled browser wallet SDK missing");
const savedBuffer = globalThis.Buffer;
try {
  globalThis.Buffer = undefined;
  const sdk = await import(pathToFileURL(path.join(directory, filename)).href);
  const decoded = sdk.Transaction.from(new Uint8Array(bytes));
  assert(decoded.verifySignatures());
  assert.equal(decoded.serialize().toString("base64"), bytes.toString("base64"));
  console.log(
    "Production browser SDK: transaction decode, signature verification and base64 serialization work without a global Node Buffer.",
  );
} finally {
  globalThis.Buffer = savedBuffer;
}
