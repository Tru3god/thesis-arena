import { expect, it } from "vitest";
import { assetUsd, portfolioTotal } from "./portfolio";
const asset = {
  id: "native",
  balance: "1234567890123456789",
  decimals: 18,
  symbol: "ETH",
  supported: true,
};
it("values actual atomic balances without rounding to whole tokens", () => {
  expect(assetUsd(asset, 2000)).toBeCloseTo(2469.135780247);
});
it("keeps missing and invalid prices unpriced, but empty balances equal zero", () => {
  expect(assetUsd(asset, null)).toBeNull();
  expect(assetUsd(asset, NaN)).toBeNull();
  expect(assetUsd({ ...asset, balance: "0" }, null)).toBe(0);
});
it("adds distinct chain balances and never substitutes zero for total outage", () => {
  const row = { network: "base" as const, usd: 25, unpriced: 0, warnings: [] };
  expect(portfolioTotal([row, { ...row, network: "ethereum", usd: 35 }])).toBe(60);
  expect(portfolioTotal([{ ...row, usd: null }])).toBeNull();
  expect(portfolioTotal([{ ...row, usd: null }, row])).toBe(25);
});
