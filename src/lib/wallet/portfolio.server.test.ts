import { beforeEach, expect, it, vi } from "vitest";
const s = vi.hoisted(() => ({ balances: vi.fn(), quotes: vi.fn(), snapshot: vi.fn() }));
vi.mock("./chain.server", () => ({ balances: s.balances }));
vi.mock("../market-data.server", () => ({ unifiedMarketProvider: { quotes: s.quotes } }));
vi.mock("../onchain-market.server", () => ({ onchainProvider: { snapshot: s.snapshot } }));
import { walletPortfolio } from "./portfolio.server";
const addresses = { ethereum: "0x" + "a".repeat(40), solana: "11111111111111111111111111111112" };
beforeEach(() => {
  vi.resetAllMocks();
  s.balances.mockResolvedValue({
    assets: [{ id: "native", balance: "0", decimals: 18, symbol: "ETH", supported: true }],
    warnings: [],
  });
  s.quotes.mockImplementation(async (ids: string[]) => ids.map((id) => ({ id, price: 2000 })));
  s.snapshot.mockResolvedValue({ price: 2 });
});
it("values both EVM chain holdings separately and uses only verified owner addresses", async () => {
  s.balances.mockImplementation(async (n) => ({
    assets: [
      {
        id: "native",
        balance: n === "base" || n === "ethereum" ? "1000000000000000000" : "0",
        decimals: 18,
        symbol: "ETH",
        supported: true,
      },
    ],
    warnings: [],
  }));
  const p = await walletPortfolio(addresses, {});
  expect(p.networks.find((r) => r.network === "base")?.usd).toBe(2000);
  expect(p.networks.find((r) => r.network === "ethereum")?.usd).toBe(2000);
  expect(s.balances).toHaveBeenCalledWith("solana", addresses.solana, []);
  expect(s.balances).toHaveBeenCalledWith("base", addresses.ethereum, []);
});
it("keeps other networks available when one RPC fails", async () => {
  s.balances.mockImplementation(async (n) => {
    if (n === "base") throw Error("provider credential");
    return { assets: [{ id: "native", balance: "0", decimals: 18 }], warnings: [] };
  });
  const p = await walletPortfolio(addresses, {});
  expect(p.networks.find((r) => r.network === "base")?.usd).toBeNull();
  expect(p.networks.find((r) => r.network === "solana")?.usd).toBe(0);
  expect(JSON.stringify(p)).not.toContain("provider credential");
});
it("prices Solana token accounts by their exact mint and preserves all account balances", async () => {
  const mint = "So11111111111111111111111111111111111111112";
  s.balances.mockImplementation(async (n) => ({
    assets:
      n === "solana"
        ? [
            { id: "account-1", source: mint, balance: "1000000", decimals: 6 },
            { id: "account-2", source: mint, balance: "2000000", decimals: 6 },
          ]
        : [],
    warnings: [],
  }));
  const p = await walletPortfolio(addresses, {});
  expect(p.networks.find((r) => r.network === "solana")?.usd).toBe(6);
  expect(s.snapshot).toHaveBeenCalledWith({ network: "solana", address: mint });
});
it("does not assume stablecoins equal one dollar when a quote is missing", async () => {
  s.balances.mockResolvedValue({
    assets: [{ id: "0x" + "b".repeat(40), symbol: "USDC", balance: "1000000", decimals: 6 }],
    warnings: ["Discovery limited"],
  });
  s.snapshot.mockRejectedValue(Error("unavailable"));
  const p = await walletPortfolio(addresses, {});
  expect(p.networks.every((r) => r.usd === null && r.unpriced === 1)).toBe(true);
  expect(p.networks[0]?.warnings).toEqual(["Discovery limited"]);
});
it("includes real Solana USDC market value even when the DEX provider fails", async () => {
  const mint = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
  s.balances.mockImplementation(async (n) => ({
    assets:
      n === "solana" ? [{ id: "account", source: mint, decimals: 6, balance: "125500000" }] : [],
    warnings: [],
  }));
  s.snapshot.mockRejectedValue(Error("DEX unavailable"));
  s.quotes.mockImplementation(async (ids: string[]) => ids.map((id) => ({ id, price: 0.998 })));
  const p = await walletPortfolio(addresses, {});
  expect(p.networks.find((r) => r.network === "solana")?.usd).toBeCloseTo(125.249);
  expect(s.quotes).toHaveBeenCalledWith(["cmc-3408"]);
  expect(s.snapshot).not.toHaveBeenCalled();
});
it("falls back to the exact USDC mint quote when directory pricing fails", async () => {
  const mint = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
  s.balances.mockImplementation(async (n) => ({
    assets:
      n === "solana" ? [{ id: "account", source: mint, decimals: 6, balance: "10000000" }] : [],
    warnings: [],
  }));
  s.quotes.mockRejectedValue(Error("directory unavailable"));
  s.snapshot.mockResolvedValue({ price: 0.99 });
  const p = await walletPortfolio(addresses, {});
  expect(p.networks.find((r) => r.network === "solana")?.usd).toBeCloseTo(9.9);
  expect(s.snapshot).toHaveBeenCalledWith({ network: "solana", address: mint });
});
