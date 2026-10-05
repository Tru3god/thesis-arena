import { useEffect, useRef } from "react";
import { useTheme } from "./theme-provider";
import type { PricePoint } from "@/lib/market-input";
export function MarketChart({
  points,
  target,
}: {
  points: PricePoint[];
  target?: number | null | undefined;
}) {
  const { resolved } = useTheme();
  const dark = resolved === "dark";
  const container = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let disposed = false;
    let cleanup: (() => void) | undefined;
    void import("lightweight-charts").then(({ createChart, LineSeries, ColorType, LineStyle }) => {
      if (disposed || !container.current) return;
      const chart = createChart(container.current, {
        autoSize: true,
        height: 320,
        layout: {
          background: { type: ColorType.Solid, color: dark ? "#141414" : "#faf9f6" },
          textColor: dark ? "#d8d4cc" : "#292923",
          attributionLogo: true,
        },
        grid: {
          vertLines: { color: dark ? "#343434" : "#e2e0d9" },
          horzLines: { color: dark ? "#343434" : "#e2e0d9" },
        },
        timeScale: { timeVisible: true },
      });
      const series = chart.addSeries(LineSeries, {
        color: dark ? "#e6b86b" : "#8c5a12",
        priceFormat: {
          type: "custom",
          formatter: (v: number) =>
            `$${v.toLocaleString(undefined, { maximumSignificantDigits: 6 })}`,
        },
      });
      series.setData(
        [...new Map(points.map((p) => [Math.floor(p.time / 1000), p.price]))]
          .sort(([a], [b]) => a - b)
          .map(([time, value]) => ({
            time: time as import("lightweight-charts").UTCTimestamp,
            value,
          })),
      );
      if (target != null && target > 0)
        series.createPriceLine({
          price: target,
          color: dark ? "#d8d4cc" : "#292923",
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: true,
          title: "Original target",
        });
      chart.timeScale().fitContent();
      cleanup = () => chart.remove();
    });
    return () => {
      disposed = true;
      cleanup?.();
    };
  }, [points, target, dark]);
  return (
    <>
      <div
        ref={container}
        role="img"
        aria-label="Historical USD price chart"
        style={{ height: 320 }}
      />
      <p className="quiet-copy">
        Charts rendered with{" "}
        <a href="https://www.tradingview.com/" target="_blank" rel="noopener noreferrer">
          TradingView Lightweight Charts™
        </a>
        . Copyright (с) 2025 TradingView, Inc.
      </p>
    </>
  );
}
