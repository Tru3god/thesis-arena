import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { ProtectedSettlementPanel } from "@/components/protected-settlement-panel";

const original = {
  target: "$125 USD",
  invalidation: "Private original criteria for this edition.",
};
afterEach(cleanup);
it("renders nothing until the protected original has been authorised", () => {
  const { container } = render(<ProtectedSettlementPanel original={null} expiresAt="2027-01-07" />);
  expect(container).toBeEmptyDOMElement();
});
it("uses protected original terms and distinguishes independent verification from automatic grading", () => {
  render(<ProtectedSettlementPanel original={original} expiresAt="2027-01-07T12:00:00Z" />);
  expect(screen.getByText("$125 USD")).toBeInTheDocument();
  expect(screen.getByRole("status")).toHaveTextContent("Not automatically graded");
  expect(screen.queryByText(/48-hour/)).not.toBeInTheDocument();
  expect(screen.queryByText("Settled — Correct")).not.toBeInTheDocument();
  const criteria = screen.getByText(original.invalidation);
  expect(criteria).not.toBeVisible();
  fireEvent.click(screen.getByText("View original criteria"));
  expect(criteria).toBeVisible();
  expect(screen.getByRole("heading", { name: "Independent review" })).toBeVisible();
  expect(screen.queryByRole("button")).not.toBeInTheDocument();
});
it("removes the panel and protected terms when access is lost", () => {
  const { rerender, container } = render(
    <ProtectedSettlementPanel original={original} expiresAt={null} />,
  );
  fireEvent.click(screen.getByText("View original criteria"));
  expect(screen.getByText(original.invalidation)).toBeVisible();
  rerender(<ProtectedSettlementPanel original={null} expiresAt={null} />);
  expect(container).toBeEmptyDOMElement();
  expect(screen.queryByText(original.target)).not.toBeInTheDocument();
});
it("handles an absent target and deadline without inventing a price or date", () => {
  render(<ProtectedSettlementPanel original={{ ...original, target: " " }} expiresAt="invalid" />);
  expect(screen.getByText("None set")).toBeInTheDocument();
  expect(screen.getByText("Not specified")).toBeInTheDocument();
});
it("shows saved automatic grading for authorised readers and removes it on access loss", () => {
  const automatic = {
    record: {
      target_price: 125,
      position: "Bullish" as const,
      created_at: "2026-12-01T00:00:00Z",
      expires_at: "2027-01-07T00:00:00Z",
      prediction_outcome: null,
      resolution_verified_at: null,
      resolution_source: null,
      resolution_accuracy_eligible: null,
    },
    automatic: {
      rule: "cg_reach_close" as const,
      provider: "coingecko" as const,
      state: "waiting",
      note: null,
      checkedAt: null,
      nextCheck: null,
      reference: {
        provider: "coingecko" as const,
        version: 2 as const,
        kind: "coin" as const,
        coinId: "solana",
        intervalSeconds: 3600 as const,
        confirmationDelaySeconds: 172800 as const,
      },
    },
    verifiedClose: null,
    evidenceUnavailable: false,
  };
  const { rerender, container } = render(
    <ProtectedSettlementPanel original={original} expiresAt={null} settlement={automatic} />,
  );
  expect(screen.getByText("Automatic settlement")).toBeVisible();
  expect(screen.queryByText("Not automatically graded")).not.toBeInTheDocument();
  fireEvent.click(screen.getByText("View settlement details"));
  expect(screen.getByText(original.invalidation)).toBeVisible();
  expect(screen.getByText("48-hour policy")).toBeVisible();
  rerender(<ProtectedSettlementPanel original={null} expiresAt={null} settlement={automatic} />);
  expect(container).toBeEmptyDOMElement();
});
