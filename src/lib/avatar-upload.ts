import { supabase } from "@/integrations/supabase/client";
import { AVATAR_BUCKET, AVATAR_MAX_BYTES, validateAvatarFile } from "./profile-input";

/** Decode and re-encode to strip metadata and SVG/active content; use a new URL each time. */
export async function uploadAvatar(file: File, userId: string) {
  validateAvatarFile(file);
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error("This image could not be read. Choose another image.");
  });
  try {
    const scale = Math.min(1, 512 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Your browser could not prepare this image.");
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/webp", 0.85),
    );
    if (!blob || blob.type !== "image/webp" || blob.size > AVATAR_MAX_BYTES)
      throw new Error("Could not prepare your photo. Try another image.");
    const path = `${userId}/${crypto.randomUUID()}.webp`;
    const result = await supabase.storage
      .from(AVATAR_BUCKET)
      .upload(path, blob, { contentType: "image/webp", upsert: false });
    if (result.error) throw new Error("Could not upload your photo. Please retry.");
    return { path, url: supabase.storage.from(AVATAR_BUCKET).getPublicUrl(path).data.publicUrl };
  } finally {
    bitmap.close();
  }
}
