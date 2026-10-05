import { z } from "zod";
export const THESIS_IMAGE_BUCKET = "thesis-images";
export const THESIS_IMAGE_LIMIT = 10;
export const THESIS_IMAGE_BYTES = 5 * 1024 * 1024;
export const imagePathsSchema = z
  .array(z.string().regex(/^[a-f0-9-]{36}\/[a-f0-9-]{36}\/[a-f0-9-]{36}\.png$/))
  .max(THESIS_IMAGE_LIMIT)
  .refine((paths) => new Set(paths).size === paths.length, "Remove duplicate images.");
export function validateThesisImage(file: Pick<File, "size" | "type">) {
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type))
    throw new Error("Choose JPG, PNG or WebP images.");
  if (!file.size || file.size > THESIS_IMAGE_BYTES)
    throw new Error("Each image must be 5 MB or smaller.");
}
export function validPngHeader(bytes: Uint8Array) {
  if (
    bytes.length < 33 ||
    ![137, 80, 78, 71, 13, 10, 26, 10].every((n, i) => bytes[i] === n) ||
    ![0, 0, 0, 13, 73, 72, 68, 82].every((n, i) => bytes[i + 8] === n)
  )
    return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(16),
    height = view.getUint32(20);
  return width > 0 && height > 0 && width <= 8192 && height <= 8192 && width * height <= 16_777_216;
}
