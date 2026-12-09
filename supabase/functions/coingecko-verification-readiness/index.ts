/* global Deno */
import { checkCgReadiness } from "../automatic-settlement/coingecko.ts";
Deno.serve(async (request: Request) => {
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
  const secret = Deno.env.get("THESIS_SETTLEMENT_JOB_SECRET");
  if (!secret || secret.length < 32) return new Response("Unauthorized", { status: 401 });
  const hash = async (value: string) =>
    new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
  const [a, b] = await Promise.all([
    hash(secret),
    hash(request.headers.get("x-thesis-job-secret") ?? ""),
  ]);
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) mismatch |= a[i]! ^ b[i]!;
  if (mismatch) return new Response("Unauthorized", { status: 401 });
  const result = await checkCgReadiness({ proKey: Deno.env.get("COINGECKO_PRO_API_KEY") });
  return Response.json(result, { status: result.ready ? 200 : 503 });
});
