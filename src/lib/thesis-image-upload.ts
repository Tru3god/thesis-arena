import { supabase } from "@/integrations/supabase/client";
import { THESIS_IMAGE_BUCKET, THESIS_IMAGE_BYTES, validateThesisImage } from "./thesis-image-input";
export type DraftImage = { id: string; file: File };
export async function prepareThesisImage(file: File): Promise<Blob> {
  validateThesisImage(file);
  const image = await createImageBitmap(file).catch(() => {
    throw new Error("This image could not be read. Choose another image.");
  });
  try {
    if (image.width > 8192 || image.height > 8192 || image.width * image.height > 16_777_216)
      throw new Error(
        "Choose an image with at most 16 million pixels and dimensions under 8193 pixels.",
      );
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Your browser could not prepare this image.");
    context.drawImage(image, 0, 0);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob || blob.type !== "image/png" || blob.size > THESIS_IMAGE_BYTES)
      throw new Error("The prepared image exceeds 5 MB. Reduce its dimensions and try again.");
    return blob;
  } finally {
    image.close();
  }
}
export async function uploadThesisImage(
  image: DraftImage,
  userId: string,
  thesisId: string,
  blob: Blob,
) {
  const path = `${userId}/${thesisId}/${image.id}.png`;
  const bucket = supabase.storage.from(THESIS_IMAGE_BUCKET);
  const result = await bucket.upload(path, blob, { contentType: "image/png", upsert: false });
  if (result.error) {
    if (
      !["400", "409"].includes(String(result.error.statusCode)) ||
      !/already exists|duplicate/i.test(result.error.message)
    )
      throw new Error("Could not upload an analysis image. Retry your submission.");
    const existing = await bucket.download(path);
    if (existing.error || !existing.data)
      throw new Error("Could not verify the uploaded image. Retry your submission.");
    const digest = async (b: Blob) =>
      Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", await b.arrayBuffer()))).join(
        ",",
      );
    if ((await digest(existing.data)) !== (await digest(blob)))
      throw new Error("An uploaded image differs from this submission. Start a new thesis.");
  }
  return path;
}
