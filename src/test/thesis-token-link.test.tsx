import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { ThesisTokenLink } from "@/components/thesis-token-link";
import type { Thesis } from "@/lib/theses";
vi.mock("@tanstack/react-router", () => ({
  Link: ({
    to,
    params,
    search,
    children,
  }: {
    to: string;
    params?: Record<string, string>;
    search?: { query: string };
    children: ReactNode;
  }) => (
    <a
      href={
        Object.entries(params ?? {}).reduce(
          (path, [key, value]) => path.replace(`$${key}`, value),
          to,
        ) + (search ? `?query=${encodeURIComponent(search.query)}` : "")
      }
    >
      {children}
    </a>
  ),
}));
afterEach(cleanup);
const thesis = { asset: "Bitcoin", ticker: "BTC" } as Thesis;
const show = (changes: Partial<Thesis> = {}) =>
  render(<ThesisTokenLink thesis={{ ...thesis, ...changes }}>Bitcoin / BTC</ThesisTokenLink>);
describe("published thesis token navigation", () => {
  it("links legacy Bitcoin directly without guessing from its ticker", () => {
    show();
    expect(screen.getByRole("link")).toHaveAttribute("href", "/tokens/bitcoin");
  });
  it("uses the saved token ID for other catalog assets", () => {
    show({ asset: "Jupiter", ticker: "JUP", marketTokenId: "jupiter-exchange-solana" });
    expect(screen.getByRole("link")).toHaveAttribute("href", "/tokens/jupiter-exchange-solana");
  });
  it("uses an exact chain and contract for attached meme coins", () => {
    const address = "So11111111111111111111111111111111111111112";
    show({ marketIdentity: { network: "solana", address } });
    expect(screen.getByRole("link")).toHaveAttribute("href", `/onchain/solana/${address}`);
  });
  it("does not mistake an unrelated BTC ticker for Bitcoin", () => {
    show({ asset: "Another BTC Token" });
    expect(screen.getByRole("link")).toHaveAttribute("href", "/tokens?query=Another%20BTC%20Token");
  });
  it("does not turn malformed identities into token URLs", () => {
    show({ asset: "Unknown", marketTokenId: "../bitcoin" });
    expect(screen.getByRole("link")).toHaveAttribute("href", "/tokens?query=Unknown");
  });
  it.each([{ local: true }, { demo: true }])(
    "keeps demonstration theses separate (%j)",
    (flags) => {
      show(flags);
      expect(screen.queryByRole("link")).not.toBeInTheDocument();
    },
  );
});
