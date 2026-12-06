import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { WalletMemoCheck } from "./memo-check";
const m = vi.hoisted(() => ({ prepare: vi.fn(), verify: vi.fn(), send: vi.fn() }));
const owner = "11111111111111111111111111111112";
vi.mock("./context", () => ({ useThesisWallet: () => ({ sendDevnetMemoCheck: m.send }) }));
vi.mock("@/lib/wallet/memo-check.functions", () => ({
  prepareWalletMemoCheck: m.prepare,
  verifyWalletMemoCheck: m.verify,
}));
beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  m.prepare.mockResolvedValue({
    ok: true,
    value: {
      address: owner,
      memo: "THESIS wallet check v1:00000000-0000-4000-8000-000000000000",
      blockhash: "11111111111111111111111111111111",
      lastValidBlockHeight: 200,
      expires: Date.now() + 60000,
      feeLamports: 5000,
    },
  });
});
it("requires approval and an independent finalized receipt before showing success", async () => {
  m.send.mockResolvedValue("2".repeat(88));
  m.verify.mockResolvedValue({ ok: true, value: { status: "verified", slot: 123 } });
  render(<WalletMemoCheck address={owner} />);
  fireEvent.click(screen.getByText("Test Solana signing on devnet"));
  fireEvent.click(screen.getByRole("button", { name: "Prepare devnet check" }));
  const sign = await screen.findByRole("button", { name: "Approve and sign devnet memo" });
  expect(sign).toBeDisabled();
  expect(m.send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(sign);
  expect(await screen.findByText("Submitted. Check confirmation below.")).toBeInTheDocument();
  expect(screen.queryByText(/^Verified:/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Check devnet confirmation" }));
  expect(await screen.findByText(/^Verified: finalized on devnet/)).toBeInTheDocument();
  expect(m.send).toHaveBeenCalledTimes(1);
});
it("preserves uncertain submission across reload without automatically resending", async () => {
  m.send.mockRejectedValue(new Error("upstream secret"));
  const view = render(<WalletMemoCheck address={owner} />);
  fireEvent.click(screen.getByText("Test Solana signing on devnet"));
  fireEvent.click(screen.getByRole("button", { name: "Prepare devnet check" }));
  await screen.findByRole("button", { name: "Approve and sign devnet memo" });
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(screen.getByRole("button", { name: "Approve and sign devnet memo" }));
  await screen.findByText(/Signing or submission did not complete/);
  expect(screen.queryByText("upstream secret")).not.toBeInTheDocument();
  view.unmount();
  render(<WalletMemoCheck address={owner} />);
  fireEvent.click(screen.getByText("Test Solana signing on devnet"));
  await waitFor(() => expect(screen.getByText(/Submission is uncertain/)).toBeInTheDocument());
  expect(
    screen.queryByRole("button", { name: "Approve and sign devnet memo" }),
  ).not.toBeInTheDocument();
  expect(m.send).toHaveBeenCalledTimes(1);
});
