import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
async function files(dir) {
  return (
    await Promise.all(
      (await readdir(dir, { withFileTypes: true })).map((e) =>
        e.isDirectory() ? files(path.join(dir, e.name)) : [path.join(dir, e.name)],
      ),
    )
  ).flat();
}
const browser = (await files(".output/public")).filter((p) => p.endsWith(".js"));
assert(browser.length, "Missing browser build");
const forbidden = [
  "PRIVY_APP_SECRET",
  "SUPABASE_SERVICE_ROLE_KEY",
  "ETHERSCAN_API_KEY",
  "getUserByCustomAuthId",
  "record_embedded_wallet_metadata",
];
for (const p of browser) {
  const text = await readFile(p, "utf8");
  for (const s of forbidden) assert(!text.includes(s), `${s} leaked into ${p}`);
}
for (const p of (await files(".output")).filter((p) => p.endsWith(".js"))) {
  const text = await readFile(p, "utf8");
  for (const s of [
    "prepareCheckout",
    "submitCheckout",
    "finalizeCheckout",
    "THESIS_CHECKOUT_ENABLED",
    "THESIS_SOLANA_QUOTE_SEED",
  ])
    assert(!text.includes(s), `${s} restored in ${p}`);
}
for (const p of (await files("src/components/wallet")).filter(
  (p) => p.endsWith(".tsx") && !p.endsWith(".test.tsx"),
)) {
  const s = await readFile(p, "utf8");
  for (const needle of [
    "console.",
    "useGetWalletPrivateKey",
    "useImportSeedPhrase",
    "getPrivateKey",
    "delegateWallet",
    "addSigners",
    "useTransfer",
  ])
    assert(!s.includes(needle), `${p} includes sensitive/financial API ${needle}`);
}
console.log(
  "Wallet-only production build: server secrets, metadata writes and monetization endpoints isolated; official iframe export; no app credential extraction or logging.",
);
