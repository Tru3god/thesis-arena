import {
  address,
  getTransactionDecoder,
  getTransactionEncoder,
  getBase64Encoder,
  getBase64Decoder,
  getBase58Decoder,
  getAddressEncoder,
} from "@solana/kit";
function ensure(v: unknown): asserts v {
  if (!v) throw new Error("Wallet signature could not be verified. Review the transaction again.");
}
export async function authorizeHostWire(
  row: { unsigned_wire: string | null },
  host: string,
  wire: string,
) {
  ensure(row.unsigned_wire);
  const original = getTransactionDecoder().decode(getBase64Encoder().encode(row.unsigned_wire)),
    signed = getTransactionDecoder().decode(getBase64Encoder().encode(wire));
  ensure(
    original.messageBytes.length === signed.messageBytes.length &&
      original.messageBytes.every((b, i) => b === signed.messageBytes[i]),
  );
  const keys = Object.keys(signed.signatures);
  ensure(keys.length === 1 && keys[0] === host);
  const signature = signed.signatures[address(host)];
  ensure(signature);
  const key = await crypto.subtle.importKey(
    "raw",
    new Uint8Array(getAddressEncoder().encode(address(host))),
    { name: "Ed25519" },
    false,
    ["verify"],
  );
  ensure(
    await crypto.subtle.verify(
      "Ed25519",
      key,
      new Uint8Array(signature),
      new Uint8Array(signed.messageBytes),
    ),
  );
  return {
    wire: getBase64Decoder().decode(getTransactionEncoder().encode(signed)),
    signature: getBase58Decoder().decode(signature),
  };
}
