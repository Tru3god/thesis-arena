import { beforeEach, expect, it, vi } from "vitest";
import { webcrypto } from "node:crypto";
import { anchorPublishedThesis } from "./publication-anchor";
import { anchorStorageKey, snapshotHash } from "./thesis-anchor";
import type { WalletState } from "@/components/wallet/context";
const m = vi.hoisted(() => ({ prepare: vi.fn(), confirm: vi.fn(), send: vi.fn() }));
vi.mock("./thesis-anchor.functions", () => ({
  prepareThesisAnchor: m.prepare,
  confirmThesisAnchor: m.confirm,
}));
const id = "11111111-1111-4111-8111-111111111111",
  author = "22222222-2222-4222-8222-222222222222";
const address = "11111111111111111111111111111112",
  sig = "2".repeat(88);
const wallet = {
  status: "ready",
  addresses: { solana: address },
  sendThesisAnchor: m.send,
} as unknown as WalletState;
const key = anchorStorageKey(author, id, "mainnet");
beforeEach(async () => {
  vi.resetAllMocks();
  localStorage.clear();
  vi.stubGlobal("crypto", webcrypto);
  const text = JSON.stringify({ schema: "thesis-proof-v1", thesisId: id, authorId: author });
  const hash = await snapshotHash(text);
  m.prepare.mockResolvedValue({
    ok: true,
    value: {
      record: {
        thesis_id: id,
        author_id: author,
        signer: address,
        cluster: "mainnet",
        schema_version: 1,
        original_matches: true,
        snapshot_text: text,
        content_hash: hash,
        prepared_at: new Date().toISOString(),
        signature: null,
        finalized_slot: null,
        block_time: null,
        verified_at: null,
      },
      quote: {
        thesisId: id,
        hash,
        address,
        cluster: "mainnet",
        blockhash: "1".repeat(32),
        lastValidBlockHeight: 100,
        expires: Date.now() + 60000,
        feeLamports: 5000,
      },
    },
  });
  m.send.mockImplementation(async () => {
    expect(JSON.parse(localStorage.getItem(key)!)).toMatchObject({ uncertain: true });
    return sig;
  });
  m.confirm.mockResolvedValue({ ok: true, value: { status: "verified" } });
});
it("requests author approval after publication and marks anchored only after verification", async () => {
  expect(await anchorPublishedThesis(id, author, wallet)).toContain("anchored on Solana mainnet");
  expect(m.send).toHaveBeenCalledOnce();
  expect(m.confirm).toHaveBeenCalledWith({ data: { thesisId: id, signature: sig } });
  expect(JSON.parse(localStorage.getItem(key)!)).toMatchObject({
    signature: sig,
    uncertain: false,
  });
});
it("leaves publication saved after declined or ambiguous signing and never automatically resends", async () => {
  m.send.mockRejectedValue(Error("private provider details"));
  expect(await anchorPublishedThesis(id, author, wallet)).toContain("Anchor pending");
  expect(await anchorPublishedThesis(id, author, wallet)).toContain("existing anchor attempt");
  expect(m.send).toHaveBeenCalledOnce();
  expect(m.confirm).not.toHaveBeenCalled();
});
it("retains the submitted signature when finalization is delayed", async () => {
  m.confirm.mockResolvedValue({ ok: true, value: { status: "pending" } });
  expect(await anchorPublishedThesis(id, author, wallet)).toContain("Anchor pending");
  expect(JSON.parse(localStorage.getItem(key)!)).toHaveProperty("signature", sig);
});
it("leaves the anchor pending without creating a wallet or blocking the publication", async () => {
  expect(await anchorPublishedThesis(id, author, { ...wallet, status: "loading" })).toContain(
    "Anchor pending",
  );
  expect(m.prepare).not.toHaveBeenCalled();
  expect(m.send).not.toHaveBeenCalled();
});
it("refuses a mismatched cluster before approval", async () => {
  const prepared = await m.prepare();
  prepared.value.quote.cluster = "devnet";
  expect(await anchorPublishedThesis(id, author, wallet)).toContain("Anchor pending");
  expect(m.send).not.toHaveBeenCalled();
});
it("does not broadcast when recovery storage cannot be written", async () => {
  const mock = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw Error("denied");
  });
  try {
    expect(await anchorPublishedThesis(id, author, wallet)).toContain("Anchor pending");
    expect(m.send).not.toHaveBeenCalled();
  } finally {
    mock.mockRestore();
  }
});
