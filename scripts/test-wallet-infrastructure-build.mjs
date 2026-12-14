import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";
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
// A useEffect alone does not remove a dynamic import from the server bundle.
// Browser SDK initialization must never be evaluated by the production worker.
for (const p of (await files(".output/server")).filter((p) => /\.[cm]?js$/.test(p))) {
  const text = await readFile(p, "utf8");
  assert(
    !/__require\(["']base64-js["']\)/.test(text),
    `Unresolved CommonJS dependency would crash the production worker: ${p}`,
  );
  for (const s of [
    "@privy-io/react-auth",
    "PrivyProvider",
    "custom_jwt_account/authenticate",
    "pngjs",
  ])
    assert(!text.includes(s), `Browser wallet SDK reached the server bundle: ${p} (${s})`);
}
assert(
  (await Promise.all(browser.map((p) => readFile(p, "utf8")))).some((s) =>
    s.includes("custom_jwt_account/authenticate"),
  ),
  "Privy browser SDK missing from client build",
);
const forbidden = [
  "THESIS_ESCROW_DEVNET_RPC_URL",
  "prepare_thesis_mainnet_anchor",
  "record_thesis_mainnet_anchor",
  "research_bounty_funding_command",
  "authorizeFundingWire",
  "authorizeHostWire",
  "research_bounty_award_command",
  "authorizeAwardWire",
  "THESIS_BOUNTY_DEVNET_GATEWAY_KEYPAIR",
  "research_bounty_submission_command",
  "authorizeSubmissionWire",
  "PRIVY_APP_SECRET",
  "THESIS_TIPS_SOLANA_TREASURY",
  "message_digest",
  "THESIS_RESEARCH_CHECKOUT_ENABLED",
  "settle_direct_research_payment",
  "prepare_direct_research_payment",
  "SUPABASE_SERVICE_ROLE_KEY",
  "ETHERSCAN_API_KEY",
  "getUserByCustomAuthId",
  "record_embedded_wallet_metadata",
  "PRIVY_BILLING_AUTHORIZATION_KEY",
  "PRIVY_BILLING_QUORUM_ID",
  "PRIVY_POLICY_OWNER_QUORUM_ID",
  "prepare_subscription_renewal_consent",
  "prepare_subscription_renewal_consent_v2",
  "confirm_subscription_renewal_consent",
  "record_subscription_renewal_resource",
  "mark_subscription_renewal_revoked",
  "createRenewalSigner",
  "THESIS_RENEWAL_JOB_SECRET",
  "THESIS_RENEWALS_ENABLED",
  "claim_subscription_renewal",
  "arm_subscription_renewal",
  "settle_subscription_renewal",
  "worker_mark_subscription_renewal_revoked",
];
for (const p of browser) {
  const text = await readFile(p, "utf8");
  for (const s of forbidden) assert(!text.includes(s), `${s} leaked into ${p}`);
  // VITE_WALLET_SOLANA_RPC_URL is the existing public endpoint setting. The standalone
  // server-only setting and private proof RPCs must never enter the browser bundle.
  assert(!/\bWALLET_SOLANA_RPC_URL\b/.test(text), `Server mainnet RPC setting leaked into ${p}`);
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
    "useTransfer",
  ])
    assert(!s.includes(needle), `${p} includes sensitive/financial API ${needle}`);
  // Explicit monthly-renewal consent now permits one official attachment API.
  // Keep it inside the user-action handler; never permit attachment on mount or
  // in unrelated wallet components. Behavioral tests check checkbox and owner gates.
  const source = ts.createSourceFile(p, s, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  function inspect(node) {
    if (
      ts.isCallExpression(node) &&
      ((ts.isIdentifier(node.expression) && node.expression.text === "addSigners") ||
        (ts.isPropertyAccessExpression(node.expression) &&
          node.expression.name.text === "addSigners"))
    ) {
      let parent = node.parent;
      while (parent && !ts.isPropertyAssignment(parent)) parent = parent.parent;
      assert(
        p === "src/components/wallet/runtime.tsx" &&
          parent &&
          parent.name.getText(source) === "authorizeRenewal" &&
          ts.isArrowFunction(parent.initializer) &&
          parent.initializer.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword),
        `${p} attaches a wallet signer outside explicit renewal consent`,
      );
    }
    ts.forEachChild(node, inspect);
  }
  inspect(source);
}
// Exercise the built worker directly; the editor dev server can hide SSR failures.
const { default: worker } = await import(
  pathToFileURL(path.resolve(".output/server/index.mjs")).href
);
const response = await worker.fetch(
  new Request("https://thesis.test/wallet"),
  {},
  {
    waitUntil() {},
  },
);
assert.equal(response.status, 200, "Production /wallet SSR failed");
assert((await response.text()).includes("Your wallet"), "Wallet route did not render");
const earningsResponse = await worker.fetch(
  new Request("https://thesis.test/earnings"),
  {},
  { waitUntil() {} },
);
assert.equal(earningsResponse.status, 200, "Production /earnings SSR failed");
assert((await earningsResponse.text()).includes("Earnings"), "Earnings route did not render");
const renewalDenied = await worker.fetch(
  new Request("https://thesis.test/api/subscription-renewals", { method: "POST", body: "{}" }),
  {},
  { waitUntil() {} },
);
assert.equal(
  renewalDenied.status,
  401,
  "Unauthenticated renewal job must fail before database access",
);
assert.equal(renewalDenied.headers.get("Cache-Control"), "no-store");
console.log(
  "Wallet production build: server secrets, metadata and tip and research verification isolated; legacy escrow checkout disabled; official iframe export; no app credential extraction or logging.",
);

// Execute the emitted bootstrap without Node's Buffer: source-level tests miss
// browser-external stubs introduced by the production bundler.
const bootstrap = browser.find((p) => /browser-buffer-[^/]+\.js$/.test(p));
assert(bootstrap, "Missing wallet Buffer bootstrap");
const originalBuffer = globalThis.Buffer;
const originalWindow = globalThis.window;
try {
  globalThis.window = {};
  Reflect.deleteProperty(globalThis, "Buffer");
  const { ensureWalletBuffer } = await import(pathToFileURL(path.resolve(bootstrap)).href);
  ensureWalletBuffer();
  assert.equal(
    typeof globalThis.Buffer?.from,
    "function",
    "Browser Buffer was replaced by an empty stub",
  );
  assert.equal(globalThis.Buffer.from([0, 127, 255]).toString("base64"), "AH//");
} finally {
  globalThis.Buffer = originalBuffer;
  if (originalWindow === undefined) Reflect.deleteProperty(globalThis, "window");
  else globalThis.window = originalWindow;
}
console.log("Emitted wallet bootstrap provides working browser Buffer.");
