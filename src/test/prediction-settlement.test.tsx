import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PredictionSettlement } from "@/components/prediction-settlement";
import type { SettlementRecord, SettlementStatus } from "@/lib/settlement-display";
const record: SettlementRecord = {
  created_at: "2026-12-09T12:00:00Z",
  expires_at: "2027-01-09T12:00:00Z",
  target_price: 100,
};
const automatic: SettlementStatus = {
  rule: "cg_reach_close",
  provider: "coingecko",
  state: "waiting",
  reference: {
    provider: "coingecko",
    version: 2,
    kind: "coin",
    coinId: "solana",
    intervalSeconds: 3600,
    confirmationDelaySeconds: 172800,
  },
};
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
describe("settlement receipt presentation", () => {
  it("shows confirmation as incomplete, suppresses provisional prices and exposes keyboard-native details", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-09T16:00:00Z"));
    render(
      <PredictionSettlement
        record={record}
        automatic={automatic}
        pendingClaim={false}
        verifiedClose={{
          price: 123,
          observedAt: "2026-12-09T15:00:00Z",
          source: "https://example.com",
        }}
      >
        <p>Saved source details</p>
      </PredictionSettlement>,
    );
    expect(await screen.findByRole("status")).toHaveTextContent("Awaiting confirmation");
    expect(screen.getByText("Confirmation").closest("li")).toHaveAttribute("aria-current", "step");
    expect(screen.getByText("Settled").closest("li")).toHaveClass("is-future");
    expect(screen.getByText("Not settled")).toBeInTheDocument();
    expect(screen.queryByText("$123.00")).not.toBeInTheDocument();
    const summary = screen.getByText("View settlement details");
    expect(summary.closest("details")).not.toHaveAttribute("open");
    expect(screen.getByLabelText("Settlement progress")).not.toBeVisible();
    fireEvent.click(summary);
    expect(summary.closest("details")).toHaveAttribute("open");
    expect(screen.getByLabelText("Settlement progress")).toBeVisible();
    expect(screen.getByText("Saved source details")).toBeVisible();
  });
  it("shows a verified receipt and primary evidence only for a recorded outcome", () => {
    const source = "https://pro-api.coingecko.com/receipt";
    render(
      <PredictionSettlement
        record={{
          ...record,
          prediction_outcome: "correct",
          resolution_verified_at: "2027-01-12T00:00:00Z",
          resolution_source: source,
          resolution_accuracy_eligible: true,
        }}
        automatic={automatic}
        pendingClaim={false}
        verifiedClose={{ price: 105, observedAt: "2027-01-09T12:00:00Z", source }}
      >
        <p>Audit record</p>
      </PredictionSettlement>,
    );
    expect(screen.getByRole("status")).toHaveTextContent("Settled — Correct");
    expect(screen.getByText("$105.00")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /View CoinGecko evidence/ })).toHaveAttribute(
      "href",
      source,
    );
    expect(screen.getByRole("region")).toHaveAttribute("data-tone", "positive");
  });
  it("shows missing retained prices honestly and keeps manual review separate from automatic confirmation", () => {
    render(
      <PredictionSettlement
        record={{
          ...record,
          prediction_outcome: "incorrect",
          resolution_verified_at: "2027-01-12T00:00:00Z",
        }}
        automatic={automatic}
        pendingClaim={false}
        evidenceUnavailable
      >
        <span />
      </PredictionSettlement>,
    );
    expect(screen.getByText("Unavailable")).toBeInTheDocument();
    expect(screen.getByText(/No price has been substituted/)).toBeInTheDocument();
    expect(screen.getByRole("region")).toHaveAttribute("data-tone", "negative");
    cleanup();
    render(
      <PredictionSettlement record={record} pendingClaim>
        <span />
      </PredictionSettlement>,
    );
    expect(screen.getByRole("status")).toHaveTextContent("Awaiting independent review");
    expect(screen.queryByText(/48-hour/)).not.toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });
});
