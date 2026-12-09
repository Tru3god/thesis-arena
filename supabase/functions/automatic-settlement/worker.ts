import { readCgCandles, parseCgReference, type CgConfig, type CgReference } from "./coingecko.ts";
/** Edge-compatible worker: no browser or provider credentials are returned or logged. */
export type SettlementJob = {
  thesisId: string;
  lease: string;
  product?: string;
  provider?: "coingecko";
  reference?: CgReference;
  start: string;
  end: string;
};
export async function runSettlementBatch(
  rpc: (name: string, args?: Record<string, unknown>) => Promise<unknown>,
  fetcher: typeof fetch = fetch,
  clock = Date.now,
  config: CgConfig = {},
) {
  const jobs = (await rpc("thesis_claim_settlements")) as SettlementJob[];
  if (!Array.isArray(jobs) || jobs.length > 10) throw new Error("Invalid settlement batch");
  const began = clock();
  const summary = { checked: 0, settled: 0, pending: 0, failed: 0 };
  for (const job of jobs) {
    if (clock() - began >= 60_000) {
      summary.pending += jobs.length - summary.checked - summary.failed;
      break;
    }
    try {
      if (job.provider === "coingecko") {
        const start = Date.parse(job.start) / 1000,
          end = Date.parse(job.end) / 1000;
        const reference = parseCgReference(job.reference);
        if (
          end >
          Math.floor(
            (clock() - reference.confirmationDelaySeconds * 1000) /
              (reference.intervalSeconds * 1000),
          ) *
            reference.intervalSeconds
        )
          throw new Error("CoinGecko candle has not passed the publication's delay");
        const batch = await readCgCandles(job.reference, start, end, config, fetcher);
        const result = (await rpc("thesis_record_coingecko_settlement", {
          _thesis_id: job.thesisId,
          _lease: job.lease,
          _candles: batch.candles,
          _source: batch.source,
        })) as { state: string };
        summary.checked++;
        if (result.state === "settled") summary.settled++;
        else summary.pending++;
        continue;
      }
      if (
        job.provider != null ||
        !job.product ||
        !/^(BTC|ETH|SOL|ADA|AVAX|XRP|ZEC)-USD$/.test(job.product)
      )
        throw new Error("Unsupported identity");
      const start = Date.parse(job.start),
        end = Date.parse(job.end);
      if (
        !Number.isFinite(start) ||
        !Number.isFinite(end) ||
        end <= start ||
        end - start > 300 * 60_000
      )
        throw new Error("Invalid candle window");
      const url = new URL(`https://api.exchange.coinbase.com/products/${job.product}/candles`);
      url.search = new URLSearchParams({
        granularity: "60",
        start: new Date(start).toISOString(),
        end: new Date(end).toISOString(),
      }).toString();
      let candles: unknown = null;
      try {
        const response = await fetcher(url, {
          headers: { Accept: "application/json" },
          redirect: "error",
          signal: AbortSignal.timeout(8_000),
        });
        if (response.ok) candles = await response.json();
      } catch {
        /* Provider outages never become losses. */
      }
      const result = (await rpc("thesis_record_settlement", {
        _thesis_id: job.thesisId,
        _lease: job.lease,
        _candles: candles,
      })) as { state: string };
      summary.checked++;
      if (result.state === "settled") summary.settled++;
      else summary.pending++;
    } catch {
      summary.failed++;
      // Malformed provider JSON also releases the lease and records a retryable failure.
      try {
        await rpc(
          job.provider === "coingecko"
            ? "thesis_record_coingecko_settlement"
            : "thesis_record_settlement",
          {
            _thesis_id: job.thesisId,
            _lease: job.lease,
            _candles: null,
          },
        );
      } catch {
        /* Lease expiration recovers database outages. */
      }
    }
  }
  return summary;
}
export async function authorizedJob(request: Request, secret: string | undefined) {
  if (!secret || secret.length < 32) return false;
  const actual = request.headers.get("x-thesis-job-secret") ?? "";
  const hash = async (value: string) =>
    new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
  const [a, b] = await Promise.all([hash(secret), hash(actual)]);
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) mismatch |= a[i]! ^ b[i]!;
  return mismatch === 0;
}
