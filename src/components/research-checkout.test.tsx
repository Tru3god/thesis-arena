import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, expect, it, vi } from "vitest";
import { ResearchCheckoutAction } from "./research-checkout";
const s = vi.hoisted(() => ({
  send: vi.fn(),
  prepare: vi.fn(),
  verify: vi.fn(),
  read: vi.fn(),
  user: "buyer",
}));
vi.mock("@/hooks/use-session", () => ({
  useSession: () => ({ user: s.user ? { id: s.user } : null, ready: true }),
}));
vi.mock("./wallet/context", () => ({ useThesisWallet: () => ({ status: "ready", send: s.send }) }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));
vi.mock("@/lib/checkout/functions", () => ({
  prepareResearchCheckout: s.prepare,
  checkResearchCheckout: s.verify,
  readResearchCheckout: s.read,
}));
const quote = {
  id: "11111111-1111-4111-8111-111111111111",
  kind: "premium",
  targetId: "version",
  creatorId: "creator",
  creatorHandle: "alice",
  gross: "2000000",
  creator: "1800000",
  platform: "200000",
  creatorAddress: "creator-wallet",
  treasuryAddress: "treasury",
  transfer: { fee: "5000", rent: "0", expires: Date.now() + 60000, network: "solana" },
};
function show(
  kind: "premium" | "subscription" = "premium",
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
) {
  return render(
    <QueryClientProvider client={client}>
      <ResearchCheckoutAction
        kind={kind}
        targetId="version"
        creatorId="creator"
        label="Unlock thesis"
      />
    </QueryClientProvider>,
  );
}
beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  s.user = "buyer";
  s.prepare.mockResolvedValue({ ok: true, value: quote });
  s.send.mockResolvedValue("A".repeat(88));
  s.verify.mockResolvedValue({
    ok: true,
    value: {
      status: "confirmed",
      signature: "A".repeat(88),
      subscriptionId: null,
      accessGranted: true,
    },
  });
});
it("requires review and explicit confirmation before signing, then checks finalized access", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const proofKey = ["protected-thesis-anchor", "version", "buyer"];
  client.setQueryData(proofKey, { record: null });
  show("premium", client);
  fireEvent.click(screen.getByRole("button", { name: "Unlock thesis" }));
  expect(s.send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Review payment" }));
  const confirm = await screen.findByRole("button", { name: "Confirm and pay 2 USDC" });
  expect(screen.getByText("1.8 USDC")).toBeInTheDocument();
  expect(screen.getByText("0.2 USDC")).toBeInTheDocument();
  expect(s.send).not.toHaveBeenCalled();
  fireEvent.click(confirm);
  await waitFor(() => expect(s.send).toHaveBeenCalledTimes(1));
  expect(
    await screen.findByText("Payment confirmed. Refreshing your research access…"),
  ).toBeInTheDocument();
  expect(s.verify).toHaveBeenCalledWith({ data: { id: quote.id, signature: "A".repeat(88) } });
  await waitFor(() => expect(client.getQueryState(proofKey)?.isInvalidated).toBe(true));
});
it("never automatically repeats a failed or uncertain wallet send", async () => {
  s.send.mockRejectedValue(new Error("Timeout"));
  show();
  fireEvent.click(screen.getByRole("button", { name: "Unlock thesis" }));
  fireEvent.click(screen.getByRole("button", { name: "Review payment" }));
  fireEvent.click(await screen.findByRole("button", { name: "Confirm and pay 2 USDC" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Do not send another payment");
  expect(s.send).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("button", { name: "Review payment" })).not.toBeInTheDocument();
  expect(localStorage.getItem("thesis:checkout:buyer:premium:version")).toContain(quote.id);
});
it("recovers a saved signature and only retries verification", async () => {
  localStorage.setItem(
    "thesis:checkout:buyer:premium:version",
    JSON.stringify({ id: quote.id, signature: "A".repeat(88) }),
  );
  show();
  fireEvent.click(screen.getByRole("button", { name: "Unlock thesis" }));
  expect(
    await screen.findByText("Payment confirmed. Refreshing your research access…"),
  ).toBeInTheDocument();
  expect(s.send).not.toHaveBeenCalled();
  expect(s.prepare).not.toHaveBeenCalled();
});
it("explains that an initial subscription does not authorize automatic deductions", () => {
  show("subscription");
  fireEvent.click(screen.getByRole("button", { name: "Unlock thesis" }));
  expect(screen.getByText(/this payment does not authorize future deductions/)).toBeInTheDocument();
});
