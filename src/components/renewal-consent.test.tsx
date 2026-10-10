import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, expect, it, vi } from "vitest";
import { RenewalConsent } from "./renewal-consent";
import { WalletContext, type WalletState } from "./wallet/context";
const s = vi.hoisted(() => ({
  read: vi.fn(),
  prepare: vi.fn(),
  confirm: vi.fn(),
  stop: vi.fn(),
  attach: vi.fn(),
}));
vi.mock("@/lib/renewals/functions", () => ({
  readRenewalStatus: s.read,
  prepareRenewalConsent: s.prepare,
  confirmRenewalConsent: s.confirm,
  stopRenewalConsent: s.stop,
}));
const base = {
  enabled: false,
  available: true,
  status: "disabled",
  consentState: null,
  amountAtomic: "3000000",
  authorizedAt: null,
};
function show() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <WalletContext.Provider
        value={
          {
            status: "ready",
            addresses: { solana: "payer" },
            authorizeRenewal: s.attach,
          } as unknown as WalletState
        }
      >
        <RenewalConsent subscriptionId="subscription" viewerId="viewer" active />
      </WalletContext.Provider>
    </QueryClientProvider>,
  );
}
beforeEach(() => {
  vi.clearAllMocks();
  s.read.mockResolvedValue({ ok: true, value: base });
  s.prepare.mockResolvedValue({
    ok: true,
    value: {
      address: "payer",
      signerId: "signer",
      policyId: "policy",
      amountAtomic: "3000000",
      alreadyAuthorized: false,
    },
  });
  s.confirm.mockResolvedValue({ ok: true, value: true });
  s.stop.mockResolvedValue({ ok: true, value: { revoked: true } });
  s.attach.mockResolvedValue(undefined);
});
it("requires explicit consent before any provisioning or wallet mutation", async () => {
  s.confirm
    .mockResolvedValueOnce({ ok: false, error: "Not attached" })
    .mockResolvedValue({ ok: true, value: true });
  show();
  const button = await screen.findByRole("button", { name: "Authorize renewal permission" });
  expect(button).toBeDisabled();
  expect(s.prepare).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(button);
  await waitFor(() => expect(s.attach).toHaveBeenCalledTimes(1));
  expect(s.prepare).toHaveBeenCalledWith({
    data: expect.objectContaining({
      subscriptionId: "subscription",
      acknowledgement: "monthly-solana-usdc-v1",
    }),
  });
  expect(s.attach).toHaveBeenCalledWith(
    expect.objectContaining({ signerId: "signer", policyId: "policy" }),
  );
  await waitFor(() => expect(s.confirm).toHaveBeenCalledTimes(2));
});
it("recovers a lost confirmation without adding the signer again", async () => {
  show();
  await screen.findByRole("checkbox");
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(screen.getByRole("button", { name: "Authorize renewal permission" }));
  await waitFor(() => expect(s.confirm).toHaveBeenCalledTimes(2));
  expect(s.attach).not.toHaveBeenCalled();
});
it("shows pending revocation and allows retry even when authorization is disabled", async () => {
  s.read.mockResolvedValue({
    ok: true,
    value: { ...base, available: false, status: "revocation_pending", consentState: "authorized" },
  });
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Retry permission revocation" }));
  await waitFor(() => expect(s.stop).toHaveBeenCalledTimes(1));
  expect(s.attach).not.toHaveBeenCalled();
});
it("does not offer a fake authorization when rollout is disabled", async () => {
  s.read.mockResolvedValue({ ok: true, value: { ...base, available: false } });
  show();
  await waitFor(() => expect(s.read).toHaveBeenCalled());
  expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  expect(s.prepare).not.toHaveBeenCalled();
});
it("shows live renewal status and warns against duplicate payment while verification is pending", async () => {
  s.read.mockResolvedValue({
    ok: true,
    value: {
      ...base,
      enabled: true,
      consentState: "authorized",
      nextDue: "2026-11-10T01:00:00Z",
      lastPayment: "uncertain",
    },
  });
  show();
  expect(await screen.findByText(/Automatic renewals are enabled/)).toBeInTheDocument();
  expect(screen.getByText(/Do not pay again/)).toBeInTheDocument();
  expect(screen.getByText(/Next renewal boundary/)).toBeInTheDocument();
  expect(s.attach).not.toHaveBeenCalled();
});
