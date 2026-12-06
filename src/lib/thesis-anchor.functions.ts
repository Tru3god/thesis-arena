import { createServerFn } from "@tanstack/react-start";
import { queryOptions } from "@tanstack/react-query";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { SupabaseClient } from "@supabase/supabase-js";
import { anchorRecordSchema, anchorCommitmentSchema } from "./thesis-anchor";
import { WalletFault } from "./wallet/errors";
import type { WalletContext } from "./wallet/identity.server";
const target = z.object({ thesisId: z.string().uuid() }).strict();
export const getThesisAnchor = createServerFn({ method: "GET" })
  .validator((v: unknown) => target.parse(v))
  .handler(async ({ data }) => {
    const { publicClient } = await import("./thesis-db.server");
    const r = await (publicClient() as SupabaseClient).rpc("read_thesis_proof", {
      _thesis_id: data.thesisId,
    });
    if (r.error?.code === "PGRST202") return { available: false, record: null };
    if (r.error) throw new Error("Could not load Proof of Thesis. Please retry.");
    const commitment = await (publicClient() as SupabaseClient).rpc(
      "read_thesis_proof_commitment",
      { _thesis_id: data.thesisId },
    );
    if (commitment.error) throw new Error("Could not load the public proof receipt. Please retry.");
    return {
      available: true,
      record: r.data ? anchorRecordSchema.parse(r.data) : null,
      commitment: commitment.data ? anchorCommitmentSchema.parse(commitment.data) : null,
    };
  });
export const thesisAnchorQuery = (thesisId: string) =>
  queryOptions({
    queryKey: ["thesis-anchor", thesisId],
    queryFn: () => getThesisAnchor({ data: { thesisId } }),
    staleTime: 30000,
  });
export const getProtectedThesisAnchor = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((v: unknown) => target.parse(v))
  .handler(async ({ data, context }) => {
    const { setResponseHeader } = await import("@tanstack/react-start/server");
    setResponseHeader("Cache-Control", "private, no-store");
    const r = await (context.supabase as SupabaseClient).rpc("read_thesis_proof", {
      _thesis_id: data.thesisId,
    });
    if (r.error) throw new Error("Could not load the protected proof. Please retry.");
    return { record: r.data ? anchorRecordSchema.parse(r.data) : null };
  });
export const protectedThesisAnchorQuery = (thesisId: string, userId?: string) =>
  queryOptions({
    queryKey: ["protected-thesis-anchor", thesisId, userId],
    queryFn: () => getProtectedThesisAnchor({ data: { thesisId } }),
    gcTime: 0,
    staleTime: 0,
  });
export const prepareThesisAnchor = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((v: unknown) => target.extend({ receiptOnly: z.boolean().optional() }).parse(v))
  .handler(async ({ data, context }) => {
    const { anchorResult } = await import("./thesis-anchor-rpc.server");
    return anchorResult(async () => {
      const { ownedWallet } = await import("./wallet/identity.server");
      const { prepareAnchorTransaction } = await import("./thesis-anchor-chain.server");
      const owner = await ownedWallet(context as WalletContext, "solana");
      const r = await (context.supabase as SupabaseClient).rpc(
        data.receiptOnly ? "read_thesis_proof" : "prepare_thesis_mainnet_anchor",
        { _thesis_id: data.thesisId },
      );
      if (r.error)
        throw new WalletFault(
          "Could not prepare your proof. Check that the anchor migration is installed and this is your published thesis.",
        );
      const record = anchorRecordSchema.parse(r.data);
      if (record.signer !== owner || record.author_id !== context.userId)
        throw new WalletFault("Proof belongs to a different author wallet.");
      if (record.signature || data.receiptOnly) return { record, quote: null };
      return { record, quote: await prepareAnchorTransaction(record) };
    });
  });
export const confirmThesisAnchor = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((v: unknown) =>
    target.extend({ signature: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{64,88}$/) }).parse(v),
  )
  .handler(async ({ data, context }) => {
    const { anchorResult } = await import("./thesis-anchor-rpc.server");
    return anchorResult(async () => {
      const { ownedWallet } = await import("./wallet/identity.server");
      const { verifyAnchorTransaction } = await import("./thesis-anchor-chain.server");
      const owner = await ownedWallet(context as WalletContext, "solana");
      const r = await (context.supabase as SupabaseClient).rpc("read_thesis_proof", {
        _thesis_id: data.thesisId,
      });
      if (r.error || !r.data)
        throw new WalletFault("Prepare your original proof before confirming it.");
      const record = anchorRecordSchema.parse(r.data);
      if (record.signer !== owner || record.author_id !== context.userId)
        throw new WalletFault("Only the original author's wallet can confirm this proof.");
      const result = await verifyAnchorTransaction(record, data.signature);
      if (result.status !== "verified") return { status: result.status, record: null };
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const saved = await (supabaseAdmin as SupabaseClient).rpc(
        record.cluster === "devnet"
          ? "record_thesis_devnet_anchor"
          : "record_thesis_mainnet_anchor",
        {
          _thesis_id: data.thesisId,
          _signature: data.signature,
          _slot: result.slot,
          _block_time: result.blockTime,
        },
      );
      if (saved.error)
        throw new WalletFault(
          "The receipt could not be saved. Retry confirmation of this same transaction; do not sign again.",
        );
      return { status: "verified" as const, record: anchorRecordSchema.parse(saved.data) };
    });
  });
export const verifyThesisAnchor = createServerFn({ method: "POST" })
  .validator((v: unknown) => target.parse(v))
  .handler(async ({ data }) => {
    const { anchorResult } = await import("./thesis-anchor-rpc.server");
    return anchorResult(async () => {
      const { publicClient } = await import("./thesis-db.server");
      const { verifyAnchorTransaction, verifyAnchorCommitment } =
        await import("./thesis-anchor-chain.server");
      const client = publicClient() as SupabaseClient;
      const r = await client.rpc("read_thesis_proof", {
        _thesis_id: data.thesisId,
      });
      if (r.error) throw new WalletFault("Could not read the original proof.");
      const receipt = r.data
        ? null
        : await client.rpc("read_thesis_proof_commitment", { _thesis_id: data.thesisId });
      if (!r.data && (receipt?.error || !receipt?.data))
        throw new WalletFault("No public finalized anchor is available.");
      const record = r.data
        ? anchorRecordSchema.parse(r.data)
        : anchorCommitmentSchema.parse(receipt!.data);
      if (!record.signature)
        throw new WalletFault("This original proof has no finalized receipt yet.");
      const checked = r.data
        ? await verifyAnchorTransaction(anchorRecordSchema.parse(r.data), record.signature)
        : await verifyAnchorCommitment(record, record.signature);
      if (
        checked.status === "verified" &&
        (checked.slot !== record.finalized_slot ||
          Date.parse(checked.blockTime) !== Date.parse(record.block_time!))
      )
        throw new WalletFault("The on-chain receipt differs from the saved proof.");
      return checked;
    });
  });

export const verifyProtectedThesisAnchor = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((v: unknown) => target.parse(v))
  .handler(async ({ data, context }) => {
    const { anchorResult } = await import("./thesis-anchor-rpc.server");
    return anchorResult(async () => {
      const r = await (context.supabase as SupabaseClient).rpc("read_thesis_proof", {
        _thesis_id: data.thesisId,
      });
      if (r.error || !r.data)
        throw new WalletFault("Access to the original protected snapshot is required.");
      const record = anchorRecordSchema.parse(r.data);
      if (!record.signature) throw new WalletFault("This proof has no finalized receipt yet.");
      const { verifyAnchorTransaction } = await import("./thesis-anchor-chain.server");
      const checked = await verifyAnchorTransaction(record, record.signature);
      if (
        checked.status === "verified" &&
        (checked.slot !== record.finalized_slot ||
          Date.parse(checked.blockTime) !== Date.parse(record.block_time!))
      )
        throw new WalletFault("The on-chain receipt differs from the saved proof.");
      return checked;
    });
  });
