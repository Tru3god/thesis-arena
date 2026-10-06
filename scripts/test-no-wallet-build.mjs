import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";

async function files(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  return (
    await Promise.all(
      entries.map((entry) => {
        const name = path.join(directory, entry.name);
        return entry.isDirectory() ? files(name) : [name];
      }),
    )
  ).flat();
}

const removed = [
  "auth.privy.io",
  "cmuvl66pw000f0cjybbwni2zb",
  "VITE_PRIVY_APP_ID",
  "privy-wallet-runtime",
  "beginWalletVerification",
  "confirmWalletVerification",
  "prepareCheckout",
  "submitCheckout",
  "finalizeCheckout",
  "pendingCheckouts",
  "Research wallet",
];
const output = await files(".output");
assert(
  output.some((name) => name.endsWith(".js")),
  "Production build is missing",
);
for (const name of output.filter((name) => /\.(?:m?js|json)$/.test(name))) {
  const text = await readFile(name, "utf8");
  for (const identifier of removed)
    assert(!text.includes(identifier), `${name} still includes ${identifier}`);
}
const { dependencies } = JSON.parse(await readFile("package.json", "utf8"));
assert(
  !Object.keys(dependencies).some(
    (name) => /^@privy-io\//.test(name) || /^@solana(?:-program)?\//.test(name),
  ),
  "Wallet SDK remains a production dependency",
);
console.log("Production browser/server build contains no wallet provider or checkout endpoints.");
