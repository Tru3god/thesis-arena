import { z } from "zod";
import { generateAuthorizationSignature } from "@privy-io/server-auth/wallet-api";
import { renewalConfiguration } from "./resources.server";
export const SOLANA_CAIP2 = "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp";
const signature = z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{64,88}$/);
/** One HTTP request only. All errors are uncertain; never replay a signing request. */
export async function submitRenewal(walletId: string, attemptId: string, transaction: string) {
  const c = renewalConfiguration(false),
    url = `https://api.privy.io/v1/wallets/${encodeURIComponent(walletId)}/rpc`;
  const body = {
    method: "signAndSendTransaction",
    caip2: SOLANA_CAIP2,
    sponsor: false,
    reference_id: attemptId,
    params: { transaction, encoding: "base64" },
  };
  const signedHeaders = {
    "privy-app-id": c.appId,
    "privy-idempotency-key": attemptId,
  };
  const authorization = generateAuthorizationSignature({
    authorizationPrivateKey: c.billingKey,
    input: { version: 1, method: "POST", url, body, headers: signedHeaders },
  });
  if (!authorization) throw new Error("Renewal authorization signature unavailable.");
  const r = await fetch(url, {
    method: "POST",
    headers: {
      ...signedHeaders,
      "Content-Type": "application/json",
      Authorization: `Basic ${Buffer.from(`${c.appId}:${c.appSecret}`).toString("base64")}`,
      "privy-authorization-signature": authorization,
    },
    body: JSON.stringify(body),
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  if (!r.ok) throw new Error("Renewal submission outcome requires reconciliation.");
  return z
    .object({
      method: z.literal("signAndSendTransaction"),
      data: z.object({ hash: signature, caip2: z.literal(SOLANA_CAIP2) }),
    })
    .parse(await r.json()).data.hash;
}
/** Missing results are NOT proof of no charge. Remain uncertain indefinitely. */
export async function findRenewalSignature(walletId: string, attemptId: string) {
  const c = renewalConfiguration(false);
  const r = await fetch(
    `https://api.privy.io/v1/transactions?reference_id=${encodeURIComponent(attemptId)}`,
    {
      headers: {
        "privy-app-id": c.appId,
        Authorization: `Basic ${Buffer.from(`${c.appId}:${c.appSecret}`).toString("base64")}`,
      },
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    },
  );
  if (!r.ok) throw new Error("Renewal lookup unavailable.");
  const items = z
    .object({
      transactions: z.array(
        z.object({
          wallet_id: z.string(),
          reference_id: z.string().nullable().optional(),
          caip2: z.string(),
          transaction_hash: z.string().nullable(),
        }),
      ),
    })
    .parse(await r.json()).transactions;
  if (items.length === 0) return null;
  if (
    items.length !== 1 ||
    items[0]!.wallet_id !== walletId ||
    items[0]!.reference_id !== attemptId ||
    items[0]!.caip2 !== SOLANA_CAIP2
  )
    throw new Error("Renewal reference requires operator review.");
  return items[0]!.transaction_hash === null ? null : signature.parse(items[0]!.transaction_hash);
}
