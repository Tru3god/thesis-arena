/* global Deno */
import { authorizedJob, runSettlementBatch } from "./worker.ts";
Deno.serve(async (request: Request) => {
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
  if (!(await authorizedJob(request, Deno.env.get("THESIS_SETTLEMENT_JOB_SECRET"))))
    return new Response("Unauthorized", { status: 401 });
  const url = Deno.env.get("SUPABASE_URL"),
    key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return new Response("Worker configuration unavailable", { status: 503 });
  try {
    const rpc = async (name: string, args: Record<string, unknown> = {}) => {
      const response = await fetch(`${url}/rest/v1/rpc/${name}`, {
        method: "POST",
        headers: {
          apikey: key,
          Authorization: `Bearer ${key}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(args),
        signal: AbortSignal.timeout(5_000),
      });
      if (!response.ok) throw new Error("Database operation failed");
      return response.json();
    };
    return Response.json(
      await runSettlementBatch(rpc, fetch, Date.now, {
        proKey: Deno.env.get("COINGECKO_PRO_API_KEY"),
        demoKey: Deno.env.get("COINGECKO_DEMO_API_KEY"),
      }),
    );
  } catch {
    return new Response("Settlement batch unavailable; retry later", { status: 503 });
  }
});
