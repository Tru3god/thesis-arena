import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { ownedWallet, type WalletContext } from "@/lib/wallet/identity.server";
import { bountyRpc, verifyBountyFunding } from "./chain.server";
import {
  prepareSubmissionWire,
  authorizeSubmissionWire,
  verifySubmissionReceipt,
  gatewaySigner,
} from "./submission-chain.server";
import {
  bountyPhase,
  type BountyFunding,
  type BountyListing,
  type BountySubmission,
} from "./model";
import { z } from "zod";
const db = supabaseAdmin as unknown as SupabaseClient;
function publicClient() {
  const key = process.env["SUPABASE_PUBLISHABLE_KEY"]!;
  return createClient(process.env["SUPABASE_URL"]!, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: (input, init) => {
        const headers = new Headers(init?.headers);
        if (key.startsWith("sb_publishable_") && headers.get("Authorization") === `Bearer ${key}`)
          headers.delete("Authorization");
        headers.set("apikey", key);
        return fetch(input, { ...init, headers });
      },
    },
  });
}
export function submissionRpc() {
  if (process.env["THESIS_BOUNTY_DEVNET_SUBMISSIONS_ENABLED"] !== "true")
    throw new Error("Devnet research submissions are not enabled yet.");
  const url = process.env["THESIS_BOUNTY_DEVNET_RPC_URL"];
  if (!url) throw new Error("Devnet research verification is not configured.");
  return bountyRpc(url, fetch, process.env["THESIS_ESCROW_DEVNET_RPC_URL"]);
}
export async function browseBounties(page: number) {
  const client = publicClient();
  const result = await client
    .from("research_bounty_funding")
    .select(
      "*,research_request_drafts(title,brief,deliverables,judging_criteria,topic,result_visibility,winner_count),profiles(username,display_name)",
    )
    .not("funded_at", "is", null)
    .order("funded_at", { ascending: false })
    .order("request_id")
    .range(page * 20, page * 20 + 20);
  if (result.error) throw new Error("Funded bounties could not load. Please retry.");
  const items = (result.data ?? []).slice(0, 20).map((row) => {
    const { research_request_drafts: brief, profiles: author, ...funding } = row;
    return {
      funding,
      brief,
      author,
      phase: bountyPhase(funding as BountyFunding),
    } as BountyListing;
  });
  return { items, hasMore: (result.data?.length ?? 0) > 20 };
}
export async function readBounty(id: string) {
  const client = publicClient();
  const result = await client
    .from("research_bounty_funding")
    .select(
      "*,research_request_drafts(title,brief,deliverables,judging_criteria,topic,result_visibility,winner_count),profiles(username,display_name)",
    )
    .eq("request_id", id)
    .not("funded_at", "is", null)
    .maybeSingle();
  if (result.error) throw new Error("The bounty could not load. Please retry.");
  if (!result.data) return null;
  const { research_request_drafts: brief, profiles: author, ...funding } = result.data;
  return {
    funding,
    brief,
    author,
    phase: bountyPhase(funding as BountyFunding),
    submissionsEnabled: process.env["THESIS_BOUNTY_DEVNET_SUBMISSIONS_ENABLED"] === "true",
  } as BountyListing & { submissionsEnabled: boolean };
}
export async function listSubmissions(
  context: WalletContext,
  requestId?: string,
  page = 0,
  pendingOnly = false,
) {
  let query = context.supabase
    .from("research_bounty_submissions")
    .select("*")
    .order("created_at", { ascending: false })
    .order("id");
  query = requestId ? query.eq("request_id", requestId) : query.eq("user_id", context.userId);
  if (pendingOnly)
    query = query.eq("user_id", context.userId).in("status", ["prepared", "submitted"]);
  const r = await query.range(page * 100, page * 100 + 99);
  if (r.error) throw new Error("Research submissions could not load. Please retry.");
  return r.data as BountySubmission[];
}
async function command(
  c: WalletContext,
  action: string,
  id: string,
  requestId: string,
  payload: unknown,
) {
  const r = await db.rpc("research_bounty_submission_command", {
    _action: action,
    _user_id: c.userId,
    _session_id: c.claims.session_id,
    _id: id,
    _request_id: requestId,
    _payload: payload,
  });
  if (r.error || !r.data?.[0])
    throw new Error(
      "Could not save this submission. Check for an existing pending version, refresh its status and retry.",
    );
  return r.data[0] as BountySubmission;
}
async function ownedSubmission(c: WalletContext, id: string) {
  const host = await ownedWallet(c, "solana"),
    r = await c.supabase
      .from("research_bounty_submissions")
      .select("*")
      .eq("id", id)
      .eq("user_id", c.userId)
      .maybeSingle();
  if (r.error || !r.data || r.data.researcher_address !== host)
    throw new Error("Submission not found for this wallet.");
  return r.data as BountySubmission;
}
async function funding(requestId: string, rpc: ReturnType<typeof bountyRpc>) {
  const listing = await readBounty(requestId);
  if (!listing || !listing.funding.funding_signature)
    throw new Error("A verified funded bounty is required.");
  const verified = await verifyBountyFunding(
    listing.funding,
    listing.funding.funding_signature,
    rpc,
  );
  return { listing, verified };
}
export async function prepareSubmission(
  c: WalletContext,
  input: {
    id: string;
    requestId: string;
    title: string;
    content: string;
    evidenceUrl: string | null;
  },
) {
  const rpc = submissionRpc(),
    wallet = await ownedWallet(c, "solana"),
    { listing, verified } = await funding(input.requestId, rpc),
    f = listing.funding;
  if (
    f.user_id === c.userId ||
    [f.host_address, f.gateway_address, f.reviewer_address, f.treasury_address].includes(wallet)
  )
    throw new Error("You cannot submit research to your own or a platform-managed bounty.");
  if (verified.state.cancelled || verified.state.disputed || Date.now() >= Date.parse(f.deadline))
    throw new Error("Submissions are closed for this bounty.");
  // Validate configuration before freezing content. This is a dedicated devnet service signer.
  await gatewaySigner(f.gateway_address);
  let row = await command(c, "prepare", input.id, input.requestId, input);
  if (row.status !== "prepared") return { submission: row, feeLamports: null, rentLamports: null };
  if (row.unsigned_wire) return { submission: row, feeLamports: null, rentLamports: null };
  const wire = await prepareSubmissionWire(rpc, f, row, verified.slot);
  row = await command(c, "wire", row.id, row.request_id, wire);
  return { submission: row, feeLamports: wire.feeLamports, rentLamports: wire.rentLamports };
}
export async function sendSubmission(c: WalletContext, id: string, signedWire?: string) {
  const rpc = submissionRpc();
  let row = await ownedSubmission(c, id);
  if (row.status === "confirmed") return row;
  if (row.status === "expired") throw new Error("This transaction expired. Prepare a new version.");
  const { listing, verified } = await funding(row.request_id, rpc);
  if (row.status === "prepared") {
    if (!signedWire) throw new Error("Review and sign this research submission first.");
    if (
      verified.state.cancelled ||
      verified.state.disputed ||
      Date.now() >= Date.parse(listing.funding.deadline)
    )
      throw new Error("Submissions are closed.");
    const authorized = await authorizeSubmissionWire(
      row,
      signedWire,
      listing.funding.gateway_address,
    );
    row = await command(c, "stage", row.id, row.request_id, authorized);
  }
  // Recover an existing receipt before replaying the exact same signed bytes.
  let receipt: Awaited<ReturnType<typeof verifySubmissionReceipt>> | null = null;
  try {
    receipt = await verifySubmissionReceipt(rpc, listing.funding, row);
  } catch {
    /* Not finalized yet; preserve the same transaction. */
  }
  if (receipt) return command(c, "confirm", row.id, row.request_id, receipt);
  if (!row.signed_wire) throw new Error("Submission transaction is unavailable.");
  try {
    const signature = await rpc("sendTransaction", [
      row.signed_wire,
      { encoding: "base64", skipPreflight: false, preflightCommitment: "finalized", maxRetries: 0 },
    ]);
    if (signature !== row.signature) throw new Error("Unexpected signature");
  } catch {
    throw new Error(
      "Broadcast is unconfirmed. Check this submission's status before retrying the same transaction.",
    );
  }
  return row;
}
export async function refreshSubmission(c: WalletContext, id: string) {
  const rpc = submissionRpc(),
    row = await ownedSubmission(c, id);
  if (row.status === "confirmed" || row.status === "expired") return row;
  const { listing } = await funding(row.request_id, rpc);
  if (row.signature) {
    const status = z
      .object({
        value: z.array(
          z.object({ err: z.unknown(), confirmationStatus: z.string().nullable() }).nullable(),
        ),
      })
      .parse(
        await rpc("getSignatureStatuses", [[row.signature], { searchTransactionHistory: true }]),
      );
    const s = status.value[0];
    if (s && s.err === null && s.confirmationStatus === "finalized")
      return command(
        c,
        "confirm",
        row.id,
        row.request_id,
        await verifySubmissionReceipt(rpc, listing.funding, row),
      );
    if (s) {
      if (s.err !== null && s.confirmationStatus === "finalized")
        return command(c, "expire", row.id, row.request_id, {});
      return row;
    }
  }
  if (!row.blockhash) return command(c, "expire", row.id, row.request_id, {});
  const valid = z
    .object({ value: z.boolean() })
    .parse(await rpc("isBlockhashValid", [row.blockhash, { commitment: "finalized" }]));
  if (!valid.value) return command(c, "expire", row.id, row.request_id, {});
  return row;
}

export async function publicSubmissions(requestId: string, page = 0) {
  const r = await publicClient()
    .from("research_bounty_submissions")
    .select("*")
    .eq("request_id", requestId)
    .eq("status", "confirmed")
    .order("confirmed_at", { ascending: false })
    .order("id")
    .range(page * 100, page * 100 + 99);
  if (r.error) throw new Error("Public research could not load. Please retry.");
  return r.data as BountySubmission[];
}
