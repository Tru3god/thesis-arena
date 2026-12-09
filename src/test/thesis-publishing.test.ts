import { Blob as NodeBlob } from "node:buffer";
import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { publishRecord } from "@/lib/thesis-publishing.server";
import { publicationExpiry, thesisInputSchema, type ThesisInput } from "@/lib/thesis-input";
import { settlementCriteria } from "@/lib/settlement-input";

const catalog = vi.hoisted(() => vi.fn());
const cg = vi.hoisted(() => ({ prepare: vi.fn(), candles: vi.fn() }));
vi.mock("../../supabase/functions/automatic-settlement/coingecko", () => ({
  prepareCgReference: cg.prepare,
  readCgCandles: cg.candles,
  cgBatchLimit: (reference: { kind: string }) => (reference.kind === "pool" ? 999 : 744),
}));
vi.mock("@/lib/market-data.server", () => ({ marketProvider: { catalog } }));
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
  const rows = new Map<string, Record<string, unknown>>();
  const insert = vi.fn((row: Record<string, unknown>) => ({
    select: () => ({
      single: async () => {
        if (writeError) return { data: null, error: writeError };
        if (rows.has(row["id"] as string)) return { data: null, error: { code: "23505" } };
        const stored: Record<string, unknown> = { ...row, created_at: "2026-10-03T00:00:00Z" };
        rows.set(row["id"] as string, stored);
        return {
          data: { id: stored["id"], slug: stored["slug"], created_at: stored["created_at"] },
          error: null,
        };
      },
    }),
  }));
  const from = vi.fn((table: string) =>
    table === "profiles"
      ? { select: () => ({ eq: () => ({ maybeSingle: async () => profile }) }) }
      : {
          insert,
          select: () => {
            const filters: Record<string, unknown> = {};
            const query = {
              eq: (key: string, value: unknown) => {
                filters[key] = value;
                return query;
              },
              maybeSingle: async () => {
                const row = rows.get(filters["id"] as string);
                return {
                  data: row && row["author_id"] === filters["author_id"] ? row : null,
                  error: null,
                };
              },
            };
            return query;
          },
        },
  );
  return { client: { from } as unknown as SupabaseClient<Database>, insert, from, rows };
}

describe("durable publishing", () => {
  it("pins a CoinGecko reference and preflights API access once before an idempotent automatic publication", async () => {
    const ref = {
      provider: "coingecko",
      version: 2,
      kind: "coin",
      coinId: "bitcoin",
      intervalSeconds: 3600,
      confirmationDelaySeconds: 172800,
    };
    catalog.mockResolvedValue([{ id: "bitcoin", name: "Bitcoin", symbol: "btc" }]);
    cg.prepare.mockReset().mockResolvedValue(ref);
    cg.candles.mockReset().mockResolvedValue({
      candles: [[Math.floor(Date.now() / 3600_000) * 3600 - 172800, 90, 100, 80, 95]],
    });
    const db = database(),
      id = crypto.randomUUID();
    const automatic = {
      ...input,
      market_token_id: "bitcoin",
      target: "100000",
      settlement_rule: "cg_reach_close" as const,
      invalidation: settlementCriteria("cg_reach_close"),
    };
    await publishRecord(db.client, "verified-user", automatic, id);
    expect(db.insert).toHaveBeenCalledWith(
      expect.objectContaining({ verification_reference: ref, settlement_rule: "cg_reach_close" }),
    );
    cg.prepare.mockRejectedValue(new Error("Provider down"));
    await publishRecord(db.client, "verified-user", automatic, id);
    expect(cg.prepare).toHaveBeenCalledTimes(1);
    expect(cg.candles).toHaveBeenCalledTimes(1);
    expect(db.insert).toHaveBeenCalledTimes(1);
  });
  it("does not publish an automatic rule when CoinGecko preflight fails", async () => {
    catalog.mockResolvedValue([{ id: "bitcoin", name: "Bitcoin", symbol: "btc" }]);
    cg.prepare.mockResolvedValue({
      provider: "coingecko",
      version: 2,
      kind: "coin",
      coinId: "bitcoin",
      intervalSeconds: 3600,
      confirmationDelaySeconds: 172800,
    });
    cg.candles.mockRejectedValue(new Error("CoinGecko Analyst access unavailable"));
    const db = database();
    await expect(
      publishRecord(db.client, "verified-user", {
        ...input,
        market_token_id: "bitcoin",
        target: "100000",
        settlement_rule: "cg_reach_close",
        invalidation: settlementCriteria("cg_reach_close"),
      }),
    ).rejects.toThrow("Analyst access");
    expect(db.insert).not.toHaveBeenCalled();
  });
  it("routes protected research through atomic RPC without inserting a public body", async () => {
    const db = database();
    const id = crypto.randomUUID();
    const rpc = vi.fn(async () => ({
      data: [{ id, slug: `thesis-${id}`, created_at: "2026-10-09T00:00:00Z" }],
      error: null,
    }));
    Object.assign(db.client, { rpc });
    await publishRecord(
      db.client,
      "verified-user",
      {
        ...input,
        access_type: "premium",
        public_preview: "A safe public preview that does not disclose the original reasoning.",
        unlock_price_atomic: "2500000",
      },
      id,
    );
    expect(db.insert).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledWith(
      "publish_protected_thesis",
      expect.objectContaining({
        _id: id,
        _data: expect.objectContaining({
          reasoning: input.reasoning,
          access_type: "premium",
          unlock_price_atomic: "2500000",
        }),
      }),
    );
  });
  it.each(["premium", "super"] as const)(
    "pins and preflights an automatic %s original before its private RPC",
    async (access_type) => {
      const ref = {
        provider: "coingecko",
        version: 2,
        kind: "coin",
        coinId: "bitcoin",
        intervalSeconds: 3600,
        confirmationDelaySeconds: 172800,
      };
      catalog.mockResolvedValue([{ id: "bitcoin", name: "Bitcoin", symbol: "btc" }]);
      cg.prepare.mockResolvedValue(ref);
      cg.candles.mockResolvedValue({ candles: [[1, 90, 100, 80, 95]] });
      const db = database(),
        id = crypto.randomUUID();
      const rpc = vi.fn(async () => ({
        data: [{ id, slug: `thesis-${id}`, created_at: "2026-12-09T00:00:00Z" }],
        error: null,
      }));
      Object.assign(db.client, { rpc });
      await publishRecord(
        db.client,
        "verified-user",
        {
          ...input,
          access_type,
          public_preview: "A safe public preview that does not reveal protected criteria.",
          ...(access_type === "premium" ? { unlock_price_atomic: "1000000" } : {}),
          market_token_id: "bitcoin",
          target: "125",
          settlement_rule: "cg_reach_close",
          invalidation: settlementCriteria("cg_reach_close"),
        },
        id,
      );
      expect(db.insert).not.toHaveBeenCalled();
      expect(rpc).toHaveBeenCalledWith(
        "publish_protected_thesis",
        expect.objectContaining({
          _data: expect.objectContaining({
            verification_reference: ref,
            settlement_rule: "cg_reach_close",
            target: "125",
          }),
        }),
      );
    },
  );
  it("rejects a Premium price without an exact split before contacting the database", async () => {
    const db = database();
    await expect(
      publishRecord(db.client, "verified-user", {
        ...input,
        access_type: "premium",
        public_preview: "A safe public preview that does not disclose the original reasoning.",
        unlock_price_atomic: "2500001",
      }),
    ).rejects.toThrow();
    expect(db.from).not.toHaveBeenCalled();
  });
  it("verifies owned PNG attachments, retains them on retries and rejects changed attachments", async () => {
    const author = "11111111-1111-4111-8111-111111111111",
      id = crypto.randomUUID();
    const path = `${author}/${id}/${crypto.randomUUID()}.png`;
    const bytes = new Uint8Array(33);
    bytes.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
    const view = new DataView(bytes.buffer);
    view.setUint32(16, 100);
    view.setUint32(20, 100);
    const download = vi.fn(async () => ({
      data: new NodeBlob([bytes], { type: "image/png" }),
      error: null,
    }));
    const db = database();
    Object.assign(db.client, { storage: { from: () => ({ download }) } });
    const attached = { ...input, image_paths: [path] };
    await publishRecord(db.client, author, attached, id);
    await publishRecord(db.client, author, attached, id);
    expect(download).toHaveBeenCalledTimes(1);
    expect(db.insert).toHaveBeenCalledTimes(1);
    expect(db.rows.get(id)?.["image_paths"]).toEqual([path]);
    await expect(
      publishRecord(db.client, author, { ...input, image_paths: [] }, id),
    ).rejects.toThrow("already published");
    await expect(
      publishRecord(db.client, author, { ...input, image_paths: [path] }, crypto.randomUUID()),
    ).rejects.toThrow("your own thesis");
  });

  it("validates selected token identity and retains retry safety during provider failure", async () => {
    catalog.mockResolvedValue([{ id: "bitcoin", name: "Bitcoin", symbol: "btc" }]);
    const db = database();
    const id = crypto.randomUUID();
    const selected = { ...input, market_token_id: "bitcoin" };
    const first = await publishRecord(db.client, "verified-user", selected, id);
    expect(db.rows.get(id)?.["market_token_id"]).toBe("bitcoin");
    catalog.mockRejectedValue(new Error("Provider unavailable"));
    expect(await publishRecord(db.client, "verified-user", selected, id)).toEqual(first);
    await expect(
      publishRecord(db.client, "verified-user", { ...selected, market_token_id: "ethereum" }, id),
    ).rejects.toThrow("already published");
    expect(db.insert).toHaveBeenCalledTimes(1);
  });
  it("rejects a mismatched selected token before inserting", async () => {
    catalog.mockResolvedValue([{ id: "bitcoin", name: "Bitcoin", symbol: "btc" }]);
    const db = database();
    await expect(
      publishRecord(db.client, "verified-user", { ...input, market_token_id: "ethereum" }),
    ).rejects.toThrow("does not match");
    expect(db.insert).not.toHaveBeenCalled();
  });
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
    expect(result.slug).toMatch(/^thesis-/);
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
  it("retrying an identical attempt returns the original publication without another insert", async () => {
    const db = database();
    const id = crypto.randomUUID();
    const first = await publishRecord(db.client, "verified-user", input, id);
    const retry = await publishRecord(db.client, "verified-user", input, id);
    expect(retry).toEqual(first);
    expect(db.insert).toHaveBeenCalledTimes(1);
  });
  it("concurrent attempts with the same ID resolve to one record", async () => {
    const db = database();
    const id = crypto.randomUUID();
    const results = await Promise.all([
      publishRecord(db.client, "verified-user", input, id),
      publishRecord(db.client, "verified-user", input, id),
    ]);
    expect(results[0]).toEqual(results[1]);
    expect(db.rows.size).toBe(1);
  });
  it("a retry cannot overwrite content or impersonate a published author", async () => {
    const db = database();
    const id = crypto.randomUUID();
    await publishRecord(db.client, "verified-user", input, id);
    await expect(
      publishRecord(
        db.client,
        "verified-user",
        { ...input, headline: "Changed publication content" },
        id,
      ),
    ).rejects.toThrow("already published");
    await expect(publishRecord(db.client, "another-user", input, id)).rejects.toThrow(
      "could not be published",
    );
    expect(db.rows.get(id)?.["headline"]).toBe(input.headline);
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
