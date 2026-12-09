import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { ProofDisclosure } from "@/components/proof-disclosure";
afterEach(cleanup);
it("keeps proof details hidden until the reader opens them", () => {
  render(
    <ProofDisclosure cluster="mainnet" anchored={false}>
      <p>SHA-256: preserved hash</p>
    </ProofDisclosure>,
  );
  expect(screen.getByText("Not anchored")).toBeVisible();
  expect(screen.getByText("SHA-256: preserved hash")).not.toBeVisible();
  fireEvent.click(screen.getByText("Proof of Thesis"));
  expect(screen.getByText("SHA-256: preserved hash")).toBeVisible();
  fireEvent.click(screen.getByText("Proof of Thesis"));
  expect(screen.getByText("SHA-256: preserved hash")).not.toBeVisible();
});
it("keeps the anchored network visible while the receipt stays collapsed", () => {
  render(
    <ProofDisclosure cluster="devnet" anchored>
      <p>Finalized receipt</p>
    </ProofDisclosure>,
  );
  expect(screen.getByText("Anchored on Solana devnet")).toBeVisible();
  expect(screen.getByText("Finalized receipt")).not.toBeVisible();
});
