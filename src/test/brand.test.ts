import { afterEach, expect, it, vi } from "vitest";
import { brandLogoUrl, loadBrandLogo } from "@/lib/brand";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("waits for the official artwork before returning an image for export", async () => {
  const image = { onload: null as null | (() => void), src: "" };
  vi.stubGlobal(
    "Image",
    class {
      constructor() {
        return image;
      }
    },
  );
  const ready = vi.fn();
  const promise = loadBrandLogo().then(ready);
  await Promise.resolve();
  expect(ready).not.toHaveBeenCalled();
  expect(image.src).toBe(brandLogoUrl);
  image.onload!();
  await promise;
  expect(ready).toHaveBeenCalledWith(image);
});

it("reports a retryable error rather than exporting an unbranded card when loading stalls", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("Image", class {});
  const rejected = expect(loadBrandLogo()).rejects.toThrow("Please retry the card download");
  await vi.advanceTimersByTimeAsync(8000);
  await rejected;
});
