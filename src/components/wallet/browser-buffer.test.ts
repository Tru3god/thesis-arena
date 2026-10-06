import { afterEach, expect, it } from "vitest";
import { Buffer as BrowserBuffer } from "buffer/";
import { ensureWalletBuffer } from "./browser-buffer";
const original = globalThis.Buffer;
afterEach(() => {
  globalThis.Buffer = original;
});
it("installs a working browser Buffer when the wallet loads without Node globals", () => {
  Reflect.deleteProperty(globalThis, "Buffer");
  ensureWalletBuffer();
  expect(globalThis.Buffer).toBe(BrowserBuffer);
  const transaction = globalThis.Buffer.from(new Uint8Array([0, 127, 255]));
  expect(transaction.toString("base64")).toBe("AH//");
  expect(Array.from(globalThis.Buffer.from("AH//", "base64"))).toEqual([0, 127, 255]);
});
it("preserves an existing Buffer implementation", () => {
  ensureWalletBuffer();
  expect(globalThis.Buffer).toBe(original);
});
