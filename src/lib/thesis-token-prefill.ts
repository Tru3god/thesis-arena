import { z } from "zod";
import { tokenIdSchema, type TokenIdentity } from "./market-input";
import { marketKey, onchainSchema } from "./onchain-input";

const identitySchema = z
  .object({
    id: z.string().min(1).max(200),
    name: z.string().trim().min(1).max(100),
    symbol: z.string().trim().min(1).max(20),
    directorySource: z.literal("CoinMarketCap").optional(),
    onchain: onchainSchema.optional(),
  })
  .strict()
  .refine((token) =>
    token.onchain
      ? token.id === marketKey(token.onchain)
      : tokenIdSchema.safeParse(token.id).success,
  );

export function tokenPrefillSearch(token: TokenIdentity): { token: string } {
  return {
    token: JSON.stringify(
      identitySchema.parse({
        id: token.id,
        name: token.name,
        symbol: token.symbol,
        ...(token.directorySource ? { directorySource: token.directorySource } : {}),
        ...(token.onchain ? { onchain: token.onchain } : {}),
      }),
    ),
  };
}
export function readTokenPrefill(value: unknown): TokenIdentity | undefined {
  try {
    // TanStack search parsing may already decode a JSON query value.
    if (value === undefined || JSON.stringify(value).length > 2000) return undefined;
    const result = identitySchema.safeParse(typeof value === "string" ? JSON.parse(value) : value);
    if (!result.success) return undefined;
    const token = result.data;
    return {
      id: token.id,
      name: token.name,
      symbol: token.symbol,
      ...(token.directorySource ? { directorySource: token.directorySource } : {}),
      ...(token.onchain ? { onchain: token.onchain } : {}),
    };
  } catch {
    return undefined;
  }
}
export function validateTokenPrefillSearch(search: Record<string, unknown>): { token?: string } {
  const token = readTokenPrefill(search["token"]);
  return token ? tokenPrefillSearch(token) : {};
}
