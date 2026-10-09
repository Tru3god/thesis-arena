import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import jsQR from "jsqr";
import { ThesisShareCard } from "@/components/thesis-share-card";
import { cardLines, drawThesisShareCard, thesisCardQr } from "@/lib/thesis-share-card";
import type { Thesis } from "@/lib/theses";

const thesis: Thesis = {
  id: "test",
  asset: "Jupiter",
  ticker: "JUP",
  position: "Bullish",
  headline: "$JUP to $3",
  reasoning: "Why Jupiter is undervalued…",
  conviction: 8,
  horizon: "1 year",
  invalidation: "Price closes below $1",
  author: "Tru3god",
  handle: "tru3god",
  date: "2026-10-05T10:00:00Z",
  status: "Open",
  evidence: [],
  updates: [],
  comments: [],
  votes: { agree: 0, disagree: 0 },
};
const url =
  "https://d8472f1d-bcb1-42c9-9630-ab88d5cca1f9.lovableproject.com/thesis/thesis-05f8d7e8-7509-4b7e-974f-142224c5f48f";
afterEach(cleanup);

describe("share card QR", () => {
  it("decodes the exported card's actual painted QR to the exact public URL", () => {
    // Rasterize canvas rectangle commands, then decode with an independent reader.
    const pixels = new Uint8ClampedArray(1200 * 630 * 4);
    const written: string[] = [];
    const logo = {} as HTMLImageElement;
    const drawImage = vi.fn();
    const context = {
      drawImage,
      fillStyle: "",
      font: "",
      textAlign: "start",
      measureText: (text: string) => ({ width: Array.from(text).length * 20 }),
      fillText: (text: string) => {
        written.push(text);
      },
      fillRect(x: number, y: number, width: number, height: number) {
        const value = this.fillStyle === "#ffffff" ? 255 : this.fillStyle === "#000000" ? 0 : 24;
        for (let row = y; row < y + height; row++)
          for (let col = x; col < x + width; col++) {
            const index = (row * 1200 + col) * 4;
            pixels[index] = pixels[index + 1] = pixels[index + 2] = value;
            pixels[index + 3] = 255;
          }
      },
    };
    const canvas = {
      width: 0,
      height: 0,
      getContext: () => context,
    } as unknown as HTMLCanvasElement;
    drawThesisShareCard(canvas, thesis, url, logo);
    expect(drawImage).toHaveBeenCalledWith(logo, 60, 40, 64, 64);
    expect(written).toContain(thesis.headline);
    expect(written.join(" ")).not.toContain(thesis.reasoning);
    expect(canvas.width).toBe(1200);
    expect(canvas.height).toBe(630);
    expect(jsQR(pixels, 1200, 630)?.data).toBe(url);
  });
  it("renders a clickable high-contrast QR with author and scan caption", () => {
    render(<ThesisShareCard thesis={thesis} url={url} />);
    expect(screen.getByRole("link", { name: "Read the full thesis" })).toHaveAttribute("href", url);
    expect(screen.getByRole("img", { name: "QR code to this thesis" })).toBeInTheDocument();
    expect(screen.getByText("Scan to read the full thesis")).toBeInTheDocument();
    expect(screen.getByText("THESIS by @tru3god")).toBeInTheDocument();
    expect(screen.getByText(thesis.headline)).toBeInTheDocument();
    expect(screen.queryByText(thesis.reasoning)).not.toBeInTheDocument();
  });
  it("does not offer a public QR for local demos", () => {
    render(<ThesisShareCard thesis={{ ...thesis, local: true }} url={url} />);
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    expect(screen.getByText("Local demo · no public link")).toBeInTheDocument();
    expect(thesisCardQr({ local: true }, url)).toBeNull();
  });
  it("shows loading and error feedback rather than a broken QR", () => {
    const view = render(<ThesisShareCard thesis={thesis} url="" />);
    expect(screen.getByRole("status")).toHaveTextContent("Preparing QR code");
    view.rerender(<ThesisShareCard thesis={thesis} url="javascript:alert(1)" />);
    expect(screen.getByRole("alert")).toHaveTextContent("QR unavailable");
  });
  it("uses distinct codes for distinct thesis links", () => {
    expect(thesisCardQr(thesis, url)?.data).not.toEqual(thesisCardQr(thesis, url + "-other")?.data);
  });
  it("bounds long headlines and unbroken words to available lines", () => {
    const context = { measureText: (text: string) => ({ width: Array.from(text).length * 10 }) };
    for (const text of [
      "A very long thesis headline ".repeat(20),
      "Z".repeat(140),
      "🚀".repeat(70),
    ]) {
      const lines = cardLines(context as unknown as CanvasRenderingContext2D, text, 180, 3);
      expect(lines).toHaveLength(3);
      expect(lines.every((line) => context.measureText(line).width <= 180)).toBe(true);
      expect(lines[2]).toMatch(/…$/);
    }
  });
});
