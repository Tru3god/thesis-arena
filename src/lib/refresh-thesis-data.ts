import type { QueryClient } from "@tanstack/react-query";
/** Every view of a public thesis shares these invalidation prefixes. */
export async function refreshThesisData(client: QueryClient) {
  await Promise.all(
    [
      "protected-thesis",
      "theses",
      "thesis",
      "my-theses",
      "profile-theses",
      "public-profile",
      "discovery",
      "saved-theses",
      "resolution-history",
      "review-queue",
      "token-theses",
      "thesis-market",
      "research-portfolio",
      "research-activity",
      "research-drafts",
      "liked-theses",
      "research-collections",
      "collection-theses",
    ].map((key) => client.invalidateQueries({ queryKey: [key] })),
  );
}
