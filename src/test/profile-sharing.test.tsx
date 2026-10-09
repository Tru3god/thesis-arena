import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import jsQR from "jsqr";
import { ProfileShare } from "@/components/profile-share";
import { drawProfileShareCard, profileCardQr, publicProfileUrl } from "@/lib/profile-share-card";
const profile = {
  id: "alice",
  username: "alice",
  display_name: "Alice",
  avatar_url: null,
  bio: "Alice’s analysis",
  created_at: "2026-01-01",
};
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
it("offers sharing to every visitor and copies the displayed owner's canonical URL", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  render(<ProfileShare profile={profile} />);
  fireEvent.click(screen.getByRole("button", { name: "Share profile" }));
  fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
  expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/profile/alice`);
  expect(await screen.findByRole("status")).toHaveTextContent("copied");
  expect(screen.getByRole("button", { name: "Generate profile card" })).toBeInTheDocument();
});
it("keeps a selectable URL when clipboard access fails", async () => {
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText: vi.fn().mockRejectedValue(new Error()) },
    configurable: true,
  });
  render(<ProfileShare profile={profile} />);
  fireEvent.click(screen.getByRole("button", { name: "Share profile" }));
  fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
  expect(await screen.findByRole("status")).toHaveTextContent("Select and copy");
  expect(screen.getByLabelText("Public profile URL")).toHaveValue(
    `${window.location.origin}/profile/alice`,
  );
});
describe("profile card export", () => {
  it("paints a QR that independently decodes to only the exact owner's URL", () => {
    const url = "https://d8472f1d-bcb1-42c9-9630-ab88d5cca1f9.lovableproject.com/profile/alice";
    const pixels = new Uint8ClampedArray(1200 * 630 * 4);
    const written: string[] = [];
    const logo = {} as HTMLImageElement;
    const drawImage = vi.fn();
    const context = {
      drawImage,
      fillStyle: "",
      font: "",
      textAlign: "",
      save() {},
      restore() {},
      beginPath() {},
      arc() {},
      clip() {},
      measureText: (text: string) => ({ width: Array.from(text).length * 15 }),
      fillText: (text: string) => written.push(text),
      fillRect(x: number, y: number, width: number, height: number) {
        const v = this.fillStyle === "#ffffff" ? 255 : this.fillStyle === "#000000" ? 0 : 24;
        for (let row = y; row < y + height; row++)
          for (let col = x; col < x + width; col++) {
            const i = (row * 1200 + col) * 4;
            pixels[i] = pixels[i + 1] = pixels[i + 2] = v;
            pixels[i + 3] = 255;
          }
      },
    };
    const canvas = { getContext: () => context } as unknown as HTMLCanvasElement;
    drawProfileShareCard(canvas, profile, url, null, logo);
    expect(canvas.width).toBe(1200);
    expect(canvas.height).toBe(630);
    expect(drawImage).toHaveBeenCalledWith(logo, 60, 40, 64, 64);
    expect(jsQR(pixels, 1200, 630)?.data).toBe(url);
    expect(written).toContain("@alice");
    expect(written).toContain(profile.bio);
    expect(written).toContain("Scan to view profile");
  });
  it("uses current usernames and rejects mismatched or unsafe URLs", () => {
    expect(publicProfileUrl("https://thesis.app/u/old", "Alice_New")).toBe(
      "https://thesis.app/profile/alice_new",
    );
    expect(() => profileCardQr("javascript:alert(1)")).toThrow();
    expect(() => profileCardQr("https://thesis.app/profile/alice?bio=private")).toThrow();
    expect(() =>
      drawProfileShareCard({} as HTMLCanvasElement, profile, "https://thesis.app/profile/bob"),
    ).toThrow();
  });
});
