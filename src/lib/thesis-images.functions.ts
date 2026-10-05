import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { THESIS_IMAGE_BUCKET } from "./thesis-image-input";
export const getThesisImages = createServerFn({ method: "GET" })
  .validator((value: unknown) => z.object({ thesisId: z.string().uuid() }).parse(value))
  .handler(async ({ data }) => {
    const { publicClient } = await import("./thesis-db.server");
    const client = publicClient();
    const row = await client
      .from("theses")
      .select("image_paths")
      .eq("id", data.thesisId)
      .eq("is_demo", false)
      .in("status", ["published", "resolved"])
      .maybeSingle();
    if (row.error) throw new Error("Could not load analysis images. Please retry.");
    const paths = row.data?.image_paths ?? [];
    if (!paths.length) return [];
    const result = await client.storage.from(THESIS_IMAGE_BUCKET).createSignedUrls(paths, 3600);
    if (
      result.error ||
      result.data?.length !== paths.length ||
      result.data.some((image) => image.error || !image.signedUrl)
    )
      throw new Error("Could not load analysis images. Please retry.");
    return result.data.map((image) => ({ path: image.path!, url: image.signedUrl! }));
  });
