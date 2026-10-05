import { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Blob as NodeBlob } from "node:buffer";
import { webcrypto } from "node:crypto";
import { ThesisImagePicker } from "@/components/thesis-image-picker";
import { ThesisImages } from "@/components/thesis-images";
import {
  imagePathsSchema,
  THESIS_IMAGE_BYTES,
  validPngHeader,
  validateThesisImage,
} from "@/lib/thesis-image-input";
import { prepareThesisImage, uploadThesisImage, type DraftImage } from "@/lib/thesis-image-upload";
const api = vi.hoisted(() => ({ images: vi.fn(), upload: vi.fn(), download: vi.fn() }));
vi.mock("@/lib/thesis-images.functions", () => ({
  getThesisImages: (args: unknown) => api.images(args),
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { storage: { from: () => ({ upload: api.upload, download: api.download }) } },
}));
const user = "11111111-1111-4111-8111-111111111111",
  thesis = "22222222-2222-4222-8222-222222222222";
const path = (id = crypto.randomUUID()) => `${user}/${thesis}/${id}.png`;
const file = () => new File(["png"], "analysis.png", { type: "image/png" });
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("crypto", webcrypto);
  URL.createObjectURL = vi.fn(() => "blob:preview");
  URL.revokeObjectURL = vi.fn();
  api.upload.mockResolvedValue({ error: null });
  api.images.mockResolvedValue([{ path: path(), url: "https://example.com/signed-image" }]);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
function Picker() {
  const [images, setImages] = useState<DraftImage[]>([]);
  return <ThesisImagePicker images={images} onChange={setImages} disabled={false} />;
}
function gallery() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ThesisImages thesisId={thesis} asset="Solana" />
    </QueryClientProvider>,
  );
}
describe("optional analysis image attachments", () => {
  it("enforces file type, size, duplicates and the ten-image schema cap", () => {
    validateThesisImage({ type: "image/jpeg", size: 100 });
    expect(() => validateThesisImage({ type: "image/svg+xml", size: 100 })).toThrow("JPG");
    expect(() => validateThesisImage({ type: "image/png", size: THESIS_IMAGE_BYTES + 1 })).toThrow(
      "5 MB",
    );
    expect(() => validateThesisImage({ type: "image/png", size: 0 })).toThrow();
    const paths = Array.from({ length: 10 }, () => path());
    expect(imagePathsSchema.parse(paths)).toHaveLength(10);
    expect(imagePathsSchema.safeParse([...paths, path()]).success).toBe(false);
    expect(imagePathsSchema.safeParse([paths[0], paths[0]]).success).toBe(false);
    expect(imagePathsSchema.parse([])).toEqual([]);
  });
  it("previews ten images and supports removing a selection", () => {
    render(<Picker />);
    const input = screen.getByLabelText(/ANALYSIS IMAGES/);
    fireEvent.change(input, { target: { files: Array.from({ length: 10 }, () => file()) } });
    expect(screen.getByText("10 / 10 images")).toBeInTheDocument();
    expect(input).toBeDisabled();
    expect(screen.getAllByRole("img")).toHaveLength(10);
    fireEvent.click(screen.getByRole("button", { name: "Remove image 1" }));
    expect(screen.getByText("9 / 10 images")).toBeInTheDocument();
    expect(input).toBeEnabled();
    expect(URL.revokeObjectURL).toHaveBeenCalled();
  });
  it("rejects an oversized selection without discarding existing images", () => {
    render(<Picker />);
    const input = screen.getByLabelText(/ANALYSIS IMAGES/);
    fireEvent.change(input, { target: { files: [file()] } });
    fireEvent.change(input, { target: { files: Array.from({ length: 10 }, () => file()) } });
    expect(screen.getByRole("alert")).toHaveTextContent("at most 10");
    expect(screen.getByText("1 / 10 images")).toBeInTheDocument();
  });
  it("does not accept active SVG files", () => {
    render(<Picker />);
    fireEvent.change(screen.getByLabelText(/ANALYSIS IMAGES/), {
      target: { files: [new File(["<svg/>"], "bad.svg", { type: "image/svg+xml" })] },
    });
    expect(screen.getByRole("alert")).toHaveTextContent("JPG, PNG or WebP");
    expect(screen.getByText("0 / 10 images")).toBeInTheDocument();
  });
  it("shows public gallery images and opens their full size safely", async () => {
    gallery();
    expect(await screen.findByAltText("Analysis image 1 for Solana")).toHaveAttribute(
      "src",
      "https://example.com/signed-image",
    );
    expect(screen.getByRole("link")).toHaveAttribute("rel", "noopener noreferrer");
  });
  it("offers retry when gallery signing fails", async () => {
    api.images.mockRejectedValueOnce(new Error("Unavailable"));
    gallery();
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: "Retry images" }));
    expect(await screen.findByAltText("Analysis image 1 for Solana")).toBeInTheDocument();
  });
  it("re-encodes readable images and closes decoded bitmap resources", async () => {
    const close = vi.fn();
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(async () => ({ width: 100, height: 100, close })),
    );
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage: vi.fn(),
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((callback) =>
      callback(new Blob(["png"], { type: "image/png" })),
    );
    expect((await prepareThesisImage(file())).type).toBe("image/png");
    expect(close).toHaveBeenCalled();
  });
  it("rejects oversized decoded images and releases their resources", async () => {
    const close = vi.fn();
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(async () => ({ width: 8192, height: 8192, close })),
    );
    await expect(prepareThesisImage(file())).rejects.toThrow("16 million pixels");
    expect(close).toHaveBeenCalled();
  });
  it("reuses an identical already-uploaded object without overwriting it", async () => {
    const id = crypto.randomUUID();
    const image = { id, file: file() };
    const blob = new NodeBlob(["same"], { type: "image/png" }) as unknown as Blob;
    api.upload.mockResolvedValue({
      error: { statusCode: "409", message: "The resource already exists" },
    });
    api.download.mockResolvedValue({ data: blob, error: null });
    expect(await uploadThesisImage(image, user, thesis, blob)).toBe(path(id));
    expect(api.upload).toHaveBeenCalledWith(path(id), blob, {
      contentType: "image/png",
      upsert: false,
    });
    api.download.mockResolvedValue({ data: new NodeBlob(["different"]), error: null });
    await expect(uploadThesisImage(image, user, thesis, blob)).rejects.toThrow("differs");
  });
  it("rejects fake PNG headers and excessive decoded dimensions", () => {
    const bytes = new Uint8Array(33);
    bytes.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
    const view = new DataView(bytes.buffer);
    view.setUint32(16, 100);
    view.setUint32(20, 100);
    expect(validPngHeader(bytes)).toBe(true);
    view.setUint32(16, 10000);
    expect(validPngHeader(bytes)).toBe(false);
    expect(validPngHeader(new TextEncoder().encode("<svg><script>alert(1)</script></svg>"))).toBe(
      false,
    );
  });
});
