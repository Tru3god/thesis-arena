import { render, waitFor, cleanup } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { MarketChart } from "@/components/market-chart";
const api = vi.hoisted(() => ({
  setData: vi.fn(),
  priceLine: vi.fn(),
  remove: vi.fn(),
  fit: vi.fn(),
}));
vi.mock("lightweight-charts", () => ({
  LineSeries: {},
  ColorType: { Solid: "solid" },
  LineStyle: { Dashed: 2 },
  createChart: () => ({
    addSeries: () => ({ setData: api.setData, createPriceLine: api.priceLine }),
    timeScale: () => ({ fitContent: api.fit }),
    remove: api.remove,
  }),
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
it("renders ordered second timestamps, a target line, attribution, and cleans up its chart", async () => {
  const view = render(
    <MarketChart
      points={[
        { time: 2000, price: 2 },
        { time: 1000, price: 1 },
        { time: 2000, price: 3 },
      ]}
      target={5}
    />,
  );
  await waitFor(() =>
    expect(api.setData).toHaveBeenCalledWith([
      { time: 1, value: 1 },
      { time: 2, value: 3 },
    ]),
  );
  expect(api.priceLine).toHaveBeenCalledWith(
    expect.objectContaining({ price: 5, title: "Original target" }),
  );
  expect(view.getByRole("link").getAttribute("href")).toBe("https://www.tradingview.com/");
  view.unmount();
  expect(api.remove).toHaveBeenCalledTimes(1);
});
