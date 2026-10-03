import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { publishRecord } from "@/lib/thesis-publishing.server";
import { publicationExpiry, thesisInputSchema, type ThesisInput } from "@/lib/thesis-input";

const input: ThesisInput = {
  asset: "Bitcoin",
  ticker: "BTC",
  position: "Bullish",
  headline: "An independently testable thesis",
  reasoning:
    "A detailed argument with sufficient evidence and a clear explanation of the underlying assumptions.",
  conviction: 7,
  horizon: "1 month",
  target: "",
  invalidation: "The underlying assumptions cease to hold.",
  evidence: ["https://example.com/report"],
};

function database(
  profile: { data: { id: string } | null; error: unknown } = {
    data: { id: "verified-user" },
    error: null,
  },
  writeError: unknown = null,
) {
  const insert = vi.fn().mockReturnValue({
    select: () => ({
      single: async () => ({
        data: writeError
          ? null
          : { id: "uuid", slug: "persisted-slug", created_at: "2026-10-03T00:00:00Z" },
        error: writeError,
      }),
    }),
  });
  const from = vi.fn((table: string) =>
    table === "profiles"
      ? { select: () => ({ eq: () => ({ maybeSingle: async () => profile }) }) }
      : { insert },
  );
  return { client: { from } as unknown as SupabaseClient<Database>, insert, from };
}

describe("durable publishing", () => {
  it("uses the verified principal, ignores supplied author fields, and returns the persisted URL", async () => {
    const db = database();
    const submitted = {
      ...input,
      author_id: "someone-else",
      author_name: "Spoofed",
      is_demo: true,
      created_at: "1900-01-01",
    };
    const result = await publishRecord(db.client, "verified-user", submitted);
    expect(result.slug).toBe("persisted-slug");
    expect(db.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        author_id: "verified-user",
        target: null,
        ticker: "BTC",
        slug: expect.stringMatching(/^thesis-/),
        expires_at: expect.any(String),
      }),
    );
    const record = db.insert.mock.calls[0]![0];
    expect(record).not.toHaveProperty("author_name");
    expect(record).not.toHaveProperty("is_demo");
    expect(record).not.toHaveProperty("created_at");
  });
  it("requires a profile before writing", async () => {
    const db = database({ data: null, error: null });
    await expect(publishRecord(db.client, "verified-user", input)).rejects.toThrow(
      "Complete your profile",
    );
    expect(db.insert).not.toHaveBeenCalled();
  });
  it("does not mistake a profile read failure for a missing profile", async () => {
    const db = database({ data: null, error: new Error("offline") });
    await expect(publishRecord(db.client, "verified-user", input)).rejects.toThrow(
      "Could not verify",
    );
    expect(db.insert).not.toHaveBeenCalled();
  });
  it("reports a database write failure instead of returning a local publication", async () => {
    const db = database(undefined, new Error("RLS denied"));
    await expect(publishRecord(db.client, "verified-user", input)).rejects.toThrow(
      "could not be published",
    );
  });
  it.each([
    { ticker: "ELEVENCHARS" },
    { reasoning: "x".repeat(4001) },
    { target: "x".repeat(41) },
    { conviction: 11 },
    { conviction: 1.5 },
    { horizon: "whenever" },
    { evidence: ["javascript:alert(1)"] },
  ])("rejects invalid database-bound input %j before accessing the database", async (overrides) => {
    const db = database();
    await expect(
      publishRecord(db.client, "verified-user", { ...input, ...overrides } as ThesisInput),
    ).rejects.toThrow();
    expect(db.from).not.toHaveBeenCalled();
  });
  it("normalizes tickers and supports database boundary lengths", () => {
    expect(
      thesisInputSchema.parse({
        ...input,
        ticker: " btc ",
        reasoning: "x".repeat(4000),
        target: "x".repeat(40),
      }).ticker,
    ).toBe("BTC");
  });
  it("clamps end-of-month expiries in UTC", () => {
    expect(publicationExpiry("1 month", new Date("2026-01-31T12:30:00Z"))).toBe(
      "2026-02-28T12:30:00.000Z",
    );
    expect(publicationExpiry("1 month", new Date("2028-01-31T12:30:00Z"))).toBe(
      "2028-02-29T12:30:00.000Z",
    );
  });
});
