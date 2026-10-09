import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ThesisTip, ProfileTip } from "./thesis-tip";
import type { Thesis } from "@/lib/theses";
const s = vi.hoisted(() => ({
  prepare: vi.fn(),
  prepareProfile: vi.fn(),
  verify: vi.fn(),
  send: vi.fn(),
  user: { id: "payer" } as { id: string } | null,
}));
vi.mock("@/hooks/use-session", () => ({ useSession: () => ({ user: s.user }) }));
vi.mock("./wallet/context", () => ({ useThesisWallet: () => ({ status: "ready", send: s.send }) }));
vi.mock("@/lib/tips/functions", () => ({
  prepareThesisTip: s.prepare,
  prepareProfileTip: s.prepareProfile,
  verifyThesisTip: s.verify,
}));
const thesis = {
  uuid: "11111111-1111-4111-8111-111111111111",
  id: "thesis-one",
  authorId: "publisher",
  handle: "alice",
} as Thesis;
const quote = {
  id: "22222222-2222-4222-8222-222222222222",
  creatorId: "publisher",
  creatorHandle: "alice",
  creatorAddress: "publisher-wallet",
  treasuryAddress: "treasury-wallet",
  gross: "1000000",
  creator: "900000",
  platform: "100000",
  transfer: {
    fee: "5000",
    rent: "0",
    network: "solana",
    transaction: [1],
    expires: Date.now() + 60000,
  },
};
beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  s.user = { id: "payer" };
  s.prepare.mockResolvedValue({ ok: true, value: quote });
  s.send.mockResolvedValue("1".repeat(64));
  s.verify.mockResolvedValue({ ok: true, value: { status: "pending", signature: "1".repeat(64) } });
});
afterEach(cleanup);
function mount() {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <ThesisTip thesis={thesis} />
    </QueryClientProvider>,
  );
}
it("shows the exact split before signing, prevents duplicate clicks, and waits for verification", async () => {
  mount();
  fireEvent.click(screen.getByRole("button", { name: "Tip USDC" }));
  fireEvent.click(screen.getByRole("button", { name: "Review tip" }));
  expect(await screen.findByText("0.9 USDC")).toBeInTheDocument();
  expect(screen.getByText("0.1 USDC")).toBeInTheDocument();
  expect(s.send).not.toHaveBeenCalled();
  const confirm = screen.getByRole("button", { name: "Confirm and send tip" });
  fireEvent.click(confirm);
  fireEvent.click(confirm);
  await screen.findByText("Tip awaiting verification. Do not send it again.");
  expect(s.send).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(s.verify).toHaveBeenCalled());
  expect(
    screen.queryByText("Tip confirmed. Both USDC transfers are finalized."),
  ).not.toBeInTheDocument();
  expect(JSON.parse(localStorage.getItem(`thesis:tip:payer:${thesis.uuid}`)!)).toEqual({
    id: quote.id,
    signature: "1".repeat(64),
  });
});
it("restores a submitted tip after reopening and retries only verification", async () => {
  localStorage.setItem(
    `thesis:tip:payer:${thesis.uuid}`,
    JSON.stringify({ id: quote.id, signature: "1".repeat(64) }),
  );
  s.verify.mockResolvedValue({
    ok: true,
    value: { status: "confirmed", signature: "1".repeat(64) },
  });
  mount();
  fireEvent.click(screen.getByRole("button", { name: "Tip USDC" }));
  expect(
    await screen.findByText("Tip confirmed. Both USDC transfers are finalized."),
  ).toBeInTheDocument();
  expect(s.send).not.toHaveBeenCalled();
  expect(s.prepare).not.toHaveBeenCalled();
  await waitFor(() => expect(localStorage.getItem(`thesis:tip:payer:${thesis.uuid}`)).toBeNull());
});
it("retains an ambiguous signing attempt and offers no automatic second send", async () => {
  s.send.mockRejectedValue(new Error("Provider network error"));
  mount();
  fireEvent.click(screen.getByRole("button", { name: "Tip USDC" }));
  fireEvent.click(screen.getByRole("button", { name: "Review tip" }));
  fireEvent.click(await screen.findByRole("button", { name: "Confirm and send tip" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Check wallet history");
  expect(screen.queryByRole("button", { name: "Confirm and send tip" })).not.toBeInTheDocument();
  expect(s.send).toHaveBeenCalledTimes(1);
});
it("does not display tips on demo theses", () => {
  render(<ThesisTip thesis={{ ...thesis, demo: true }} />);
  expect(screen.queryByRole("button")).not.toBeInTheDocument();
});

it("tips the profile owner through the existing confirmation flow without choosing a thesis", async () => {
  s.prepareProfile.mockResolvedValue({ ok: true, value: quote });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ProfileTip profile={{ id: "publisher", username: "alice" }} />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Tip USDC" }));
  expect(screen.getByText("Tip @alice")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Review tip" }));
  await screen.findByText("0.9 USDC");
  expect(s.prepareProfile).toHaveBeenCalledWith({
    data: { id: expect.any(String), profileId: "publisher", amount: "1" },
  });
  expect(s.prepare).not.toHaveBeenCalled();
  expect(s.send).not.toHaveBeenCalled();
});
it("blocks self-tipping from a profile", () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ProfileTip profile={{ id: "payer", username: "me" }} />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Tip USDC" }));
  expect(screen.getByText("You cannot tip yourself.")).toBeInTheDocument();
  expect(s.prepareProfile).not.toHaveBeenCalled();
});
