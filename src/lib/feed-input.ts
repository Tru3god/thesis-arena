import { z } from "zod";
export const FEED_PAGE_SIZE = 20;
export const feedInputSchema = z.object({
  page: z.number().int().min(0).max(100000).default(0),
  position: z.enum(["All", "Bullish", "Bearish"]).default("All"),
  ticker: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{0,10}$/, "Use a ticker with up to 10 letters or numbers.")
    .default(""),
  search: z
    .string()
    .trim()
    .max(100)
    .regex(
      /^[\p{L}\p{N} _.-]*$/u,
      "Search with letters, numbers, spaces, underscores, dots or hyphens.",
    )
    .default(""),
});
export type FeedInput = z.infer<typeof feedInputSchema>;
export const publicRefresh = {
  refetchInterval: 30_000,
  refetchIntervalInBackground: false,
} as const;
