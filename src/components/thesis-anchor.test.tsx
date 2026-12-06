import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { createHash, webcrypto } from "node:crypto";
import { ThesisAnchor } from "./thesis-anchor";
const m = vi.hoisted(() => ({
  prepare: vi.fn(),
  confirm: vi.fn(),
  verify: vi.fn(),
  privateVerify: vi.fn(),
  send: vi.fn(),
  refetch: vi.fn(),
  userId: "22222222-2222-4222-8222-222222222222",
  record: null as unknown,
  privateRecord: null as unknown,
  commitment: null as unknown,
}));
vi.mock("@tanstack/react-query", () => ({
  useQuery: (options: { private?: boolean }) => ({
    isPending: false,
    isError: false,
    data: {
      available: true,
      record: options.private ? m.privateRecord : m.record,
      commitment: m.commitment,
    },
    refetch: m.refetch,
  }),
}));
vi.mock("@/hooks/use-session", () => ({
  useSession: () => ({ user: m.userId ? { id: m.userId } : null }),
}));
vi.mock("./wallet/context", () => ({
  useThesisWallet: () => ({
    status: "ready",
    addresses: { solana: "11111111111111111111111111111112" },
    sendThesisAnchor: m.send,
  }),
}));
vi.mock("@/lib/thesis-anchor.functions", () => ({
  thesisAnchorQuery: () => ({}),
  protectedThesisAnchorQuery: () => ({ private: true }),
  verifyProtectedThesisAnchor: m.privateVerify,
  prepareThesisAnchor: m.prepare,
  confirmThesisAnchor: m.confirm,
  verifyThesisAnchor: m.verify,
}));
const thesisId = "11111111-1111-4111-8111-111111111111",
  authorId = "22222222-2222-4222-8222-222222222222",
  sig = "2".repeat(88);
const snapshot = JSON.stringify({
  schema: "thesis-proof-v1",
  thesisId,
  authorId,
  reasoning: "Original research",
});
const record = {
  thesis_id: thesisId,
  author_id: authorId,
  signer: "11111111111111111111111111111112",
  cluster: "devnet",
  schema_version: 1,
  original_matches: true,
  snapshot_text: snapshot,
  content_hash: createHash("sha256").update(snapshot).digest("hex"),
  prepared_at: new Date().toISOString(),
  signature: null,
  finalized_slot: null,
  block_time: null,
  verified_at: null,
};
const quote = {
  cluster: "devnet" as const,
  thesisId,
  hash: record.content_hash,
  address: record.signer,
  blockhash: "11111111111111111111111111111111",
  lastValidBlockHeight: 1000,
  expires: Date.now() + 600000,
  feeLamports: 5000,
};
beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  vi.stubGlobal("crypto", webcrypto);
  m.userId = authorId;
  m.record = record;
  m.privateRecord = null;
  m.commitment = null;
  m.prepare.mockResolvedValue({ ok: true, value: { record, quote } });
  m.send.mockResolvedValue(sig);
  m.refetch.mockResolvedValue({});
  m.confirm.mockResolvedValue({
    ok: true,
    value: {
      status: "verified",
      record: {
        ...record,
        signature: sig,
        finalized_slot: 123,
        block_time: new Date().toISOString(),
        verified_at: new Date().toISOString(),
      },
    },
  });
});
it("requires explicit approval and a verified receipt before displaying a finalized proof", async () => {
  render(<ThesisAnchor thesisId={thesisId} authorId={authorId} />);
  fireEvent.click(screen.getByRole("button", { name: "Prepare devnet proof" }));
  const sign = await screen.findByRole("button", { name: "Approve and anchor on devnet" });
  expect(sign).toBeDisabled();
  expect(m.send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(sign);
  await screen.findByRole("button", { name: "Verify original thesis" });
  expect(m.send).toHaveBeenCalledTimes(1);
  expect(m.confirm).toHaveBeenCalledWith({ data: { thesisId, signature: sig } });
});
it("recovers a stored signature without signing again or requiring another fee estimate", async () => {
  m.record = null;
  localStorage.setItem(
    `thesis:proof-devnet:${authorId}:${thesisId}`,
    JSON.stringify({ hash: record.content_hash, signature: sig, uncertain: false }),
  );
  m.prepare.mockResolvedValue({ ok: true, value: { record, quote: null } });
  render(<ThesisAnchor thesisId={thesisId} authorId={authorId} />);
  const check = await screen.findByRole("button", { name: "Check existing transaction" });
  fireEvent.click(check);
  await screen.findByRole("button", { name: "Verify original thesis" });
  expect(m.prepare).toHaveBeenCalledWith({ data: { thesisId, receiptOnly: true } });
  expect(m.send).not.toHaveBeenCalled();
});
it("does not allow another signed-in user to anchor the author’s thesis", () => {
  m.userId = "33333333-3333-4333-8333-333333333333";
  render(<ThesisAnchor thesisId={thesisId} authorId={authorId} />);
  expect(screen.queryByRole("button", { name: "Prepare devnet proof" })).not.toBeInTheDocument();
  expect(m.prepare).not.toHaveBeenCalled();
});
it("retains an uncertain submission without automatically resending", async () => {
  m.send.mockRejectedValue(Error("provider-details"));
  render(<ThesisAnchor thesisId={thesisId} authorId={authorId} />);
  fireEvent.click(screen.getByRole("button", { name: "Prepare devnet proof" }));
  await screen.findByRole("checkbox");
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(screen.getByRole("button", { name: "Approve and anchor on devnet" }));
  await screen.findByText(/Signing or submission did not complete/);
  await waitFor(() =>
    expect(
      JSON.parse(localStorage.getItem(`thesis:proof-devnet:${authorId}:${thesisId}`)!),
    ).toMatchObject({ uncertain: true }),
  );
  expect(screen.queryByText("provider-details")).not.toBeInTheDocument();
  expect(m.send).toHaveBeenCalledTimes(1);
  expect(m.confirm).not.toHaveBeenCalled();
});

it("warns about changed original fields and never reports a successful verification", async () => {
  m.record = {
    ...record,
    original_matches: false,
    signature: sig,
    finalized_slot: 123,
    block_time: new Date().toISOString(),
    verified_at: new Date().toISOString(),
  };
  render(<ThesisAnchor thesisId={thesisId} authorId={authorId} />);
  expect(
    screen.getByText(/current publication differs from this preserved original proof/),
  ).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Verify original thesis" }));
  await screen.findByText("The current publication differs from its preserved original snapshot.");
  expect(m.verify).not.toHaveBeenCalled();
});

it("shows only a public commitment when protected content is locked", async () => {
  m.userId = "33333333-3333-4333-8333-333333333333";
  m.record = null;
  const { snapshot_text: _snapshot, original_matches: _matches, ...commitment } = record;
  m.commitment = {
    ...commitment,
    cluster: "mainnet",
    signature: sig,
    finalized_slot: 123,
    block_time: new Date().toISOString(),
    verified_at: new Date().toISOString(),
  };
  m.verify.mockResolvedValue({ ok: true, value: { status: "verified" } });
  render(<ThesisAnchor thesisId={thesisId} authorId={authorId} protectedContent />);
  expect(screen.queryByText("Original snapshot and exact memo")).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Download original snapshot" }),
  ).not.toBeInTheDocument();
  expect(screen.queryByText(snapshot)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Verify on-chain commitment" }));
  await screen.findByText(/Full snapshot verification requires research access/);
  expect(m.send).not.toHaveBeenCalled();
});
it("lets an authorised protected reader verify and clears the snapshot on account change", async () => {
  m.userId = "33333333-3333-4333-8333-333333333333";
  m.record = null;
  m.privateRecord = {
    ...record,
    cluster: "mainnet",
    signature: sig,
    finalized_slot: 123,
    block_time: new Date().toISOString(),
    verified_at: new Date().toISOString(),
  };
  m.privateVerify.mockResolvedValue({ ok: true, value: { status: "verified" } });
  const view = render(<ThesisAnchor thesisId={thesisId} authorId={authorId} protectedContent />);
  expect(screen.getByText(snapshot)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Verify original thesis" }));
  await screen.findByText(/Verified now: original snapshot hash/);
  expect(m.privateVerify).toHaveBeenCalledOnce();
  expect(m.verify).not.toHaveBeenCalled();
  m.userId = ""; // Even a stale private query result must not render after sign-out.
  view.rerender(<ThesisAnchor thesisId={thesisId} authorId={authorId} protectedContent />);
  expect(screen.queryByText(snapshot)).not.toBeInTheDocument();
  expect(m.send).not.toHaveBeenCalled();
});
