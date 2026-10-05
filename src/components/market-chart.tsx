import { useEffect, useRef } from "react";
import type { PricePoint } from "@/lib/market-input";
export function MarketChart({
  points,
  target,
}: {
  points: PricePoint[];
  target?: number | null | undefined;
}) {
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
          background: { type: ColorType.Solid, color: "#141414" },
          textColor: "#d8d4cc",
          attributionLogo: true,
        },
        grid: { vertLines: { color: "#242424" }, horzLines: { color: "#242424" } },
        timeScale: { timeVisible: true },
      });
      const series = chart.addSeries(LineSeries, {
        color: "#e6b86b",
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
          color: "#d8d4cc",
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
  }, [points, target]);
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
