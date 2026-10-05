import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export const walletStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { walletConfiguration } = await import("./wallet-proof.server");
    let config;
    try {
      config = walletConfiguration(process.env);
    } catch {
      return {
        configured: false,
        genesisHash: null as string | null,
        wallet: null as string | null,
        recentProof: false,
      };
    }
    const { commerceSession } = await import("./commerce-session.server");
    const session = await commerceSession(context);
    const { commerceDb } = await import("./checkout.server");
    const row = z
      .object({ wallet: z.string(), recentProof: z.boolean() })
      .nullable()
      .parse(
        await commerceDb("checkout_wallet", {
          _user_id: session.userId,
          _session_id: session.sessionId,
          _chain: config.genesis,
        }),
      );
    return {
      configured: true,
      genesisHash: config.genesis,
      wallet: row?.wallet ?? null,
      recentProof: row?.recentProof ?? false,
    };
  });
export const prepareCheckout = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) =>
    z.object({ offerId: z.string().uuid(), requestId: z.string().uuid() }).strict().parse(d),
  )
  .handler(async ({ data, context }) => {
    const { commerceSession } = await import("./commerce-session.server");
    const session = await commerceSession(context);
    const {
      checkoutConfig,
      commerceDb,
      contextSchema,
      assertIntent,
      deploymentFromChain,
      expectedOrder,
      orderAccounts,
      signPurchase,
      ensureFunds,
    } = await import("./checkout.server");
    const config = checkoutConfig();
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const i = await supabaseAdmin.rpc("create_purchase_intent", {
      _id: data.requestId,
      _user_id: session.userId,
      _session_id: session.sessionId,
      _offer_id: data.offerId,
      _deployment_id: config.deploymentId,
    });
    if (i.error || !i.data?.[0])
      throw new Error(
        "Could not start checkout. Verify your wallet; if a checkout is already pending, retry that request or wait for its ten-minute expiry.",
      );
    const args = {
      _intent_id: data.requestId,
      _user_id: session.userId,
      _session_id: session.sessionId,
    };
    const c = contextSchema.parse(await commerceDb("checkout_context", args));
    assertIntent(c, session.userId, session.sessionId, config);
    const d = await deploymentFromChain(config.rpc, c, config);
    const wanted = expectedOrder(c, d, config.commitmentKey);
    const { orderDigest } = await import("./solana-escrow-protocol.server");
    const hash = orderDigest(
      orderAccounts(wanted, d),
      wanted,
      d.chainDomain,
      new (await import("@solana/web3.js")).PublicKey(d.treasury),
    );
    await commerceDb("save_checkout_order", { ...args, _expected: wanted, _digest: hash });
    const fresh = contextSchema.parse(await commerceDb("checkout_context", args));
    if (
      !fresh.order ||
      JSON.stringify(fresh.order.expected) !== JSON.stringify(wanted) ||
      fresh.order.order_digest !== hash
    )
      throw new Error("Stored checkout terms differ. Contact support before paying.");
    await ensureFunds(config.rpc, wanted, d);
    const block = await config.rpc.getLatestBlockhash("finalized");
    const signed = signPurchase(
      wanted,
      d,
      config.quote,
      block.blockhash,
      block.lastValidBlockHeight,
    );
    const fee = await config.rpc.getFeeForMessage(signed.tx.compileMessage(), "finalized");
    if (fee.value === null) throw new Error("Network fee could not be estimated. Retry.");
    const rent =
      (await config.rpc.getMinimumBalanceForRentExemption(348)) +
      (await config.rpc.getMinimumBalanceForRentExemption(165));
    const authorization = z.object({ signed_transaction: z.string() }).parse(
      await commerceDb("save_checkout_authorization", {
        ...args,
        _blockhash: block.blockhash,
        _height: block.lastValidBlockHeight,
        _transaction: signed.signed_transaction,
        _digest: signed.transaction_digest,
      }),
    );
    return {
      intentId: data.requestId,
      transaction: authorization.signed_transaction,
      wallet: wanted.payer,
      grossAtomic: wanted.grossAtomic,
      asset: c.asset.symbol,
      expiresAt: c.intent.expires_at,
      estimatedNetworkLamports: fee.value + rent,
    };
  });
export const submitCheckout = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) =>
    z
      .object({ intentId: z.string().uuid(), transaction: z.string().min(100).max(5000) })
      .strict()
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const { commerceSession } = await import("./commerce-session.server");
    const session = await commerceSession(context);
    const {
      checkoutConfig,
      commerceDb,
      contextSchema,
      assertIntent,
      validateBuyerTransaction,
      deploymentFromChain,
    } = await import("./checkout.server");
    const config = checkoutConfig();
    const c = contextSchema.parse(
      await commerceDb("checkout_context", {
        _intent_id: data.intentId,
        _user_id: session.userId,
        _session_id: session.sessionId,
      }),
    );
    assertIntent(c, session.userId, session.sessionId, config);
    await deploymentFromChain(config.rpc, c, config);
    const { tx, height } = validateBuyerTransaction(data.transaction, c);
    if ((await config.rpc.getBlockHeight("finalized")) > height)
      throw new Error("Transaction authorization expired. Prepare checkout again before signing.");
    const signature = (await import("bs58")).default.encode(tx.signature!);
    await commerceDb("save_checkout_submission", {
      _intent_id: data.intentId,
      _user_id: session.userId,
      _session_id: session.sessionId,
      _signature: signature,
      _blockhash: tx.recentBlockhash,
      _transaction: tx.serialize().toString("base64"),
    });
    return {
      signature: await config.rpc.sendRawTransaction(tx.serialize(), {
        skipPreflight: false,
        preflightCommitment: "finalized",
        maxRetries: 2,
      }),
    };
  });
export const finalizeCheckout = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) =>
    z
      .object({ intentId: z.string().uuid(), signature: z.string().min(64).max(100) })
      .strict()
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const { commerceSession } = await import("./commerce-session.server");
    const session = await commerceSession(context);
    // Reconciliation remains available with the switch off and after intent/session expiry.
    // The user must still have a current authenticated session and own the immutable intent.
    const { commerceDb, contextSchema } = await import("./checkout.server");
    const c = contextSchema.parse(
      await commerceDb("checkout_context", {
        _intent_id: data.intentId,
        _user_id: session.userId,
        _session_id: session.sessionId,
      }),
    );
    if (!c.order) throw new Error("Checkout has no signed order.");
    const { configuredReceiptRpc, verifySolanaReceipt } =
      await import("./solana-escrow-verifier.server");
    const url = process.env["THESIS_SOLANA_RPC_URL"];
    if (!url)
      throw new Error("Receipt verification is not configured. Retain your transaction signature.");
    await commerceDb("begin_checkout_check", {
      _intent_id: data.intentId,
      _user_id: session.userId,
      _session_id: session.sessionId,
    });
    const proof = await verifySolanaReceipt(
      configuredReceiptRpc(url),
      c.order.expected.deployment,
      { ...c.order.expected, authorizedBlockhashes: c.blockhashes },
      data.signature,
    );
    const receipt = await commerceDb("settle_checkout", {
      _intent_id: data.intentId,
      _user_id: session.userId,
      _session_id: session.sessionId,
      _evidence: proof.canonicalEvidence,
    });
    return { receiptId: z.string().uuid().parse(receipt) };
  });
export const editionOffers = createServerFn({ method: "GET" })
  .validator((d: unknown) => z.object({ thesisId: z.string().uuid() }).parse(d))
  .handler(async ({ data }) => {
    const { publicClient } = await import("./thesis-db.server");
    const sb = publicClient();
    const versions = await sb
      .from("research_versions")
      .select("id,edition,change_summary,created_at")
      .eq("thesis_id", data.thesisId)
      .order("edition", { ascending: false })
      .limit(100);
    if (versions.error) throw new Error("Could not load research editions.");
    if (!versions.data?.length) return { editions: [], enabled: false };
    const [offers, assets] = await Promise.all([
      sb
        .from("research_offers")
        .select("id,version_id,description,asset_id,amount_atomic")
        .in(
          "version_id",
          versions.data.map((v) => v.id),
        )
        .order("created_at", { ascending: false })
        .limit(500),
      sb.rpc("research_payment_assets"),
    ]);
    if (offers.error || assets.error) throw new Error("Could not load research offers.");
    let enabled = false;
    try {
      const { checkoutConfig } = await import("./checkout.server");
      checkoutConfig();
      enabled = true;
    } catch {
      /* intentionally disabled until configuration is reviewed */
    }
    return {
      enabled,
      editions: versions.data.map((v) => ({
        ...v,
        offers: (offers.data ?? [])
          .filter((o) => o.version_id === v.id)
          .map((o) => ({
            ...o,
            amountAtomic: String(o.amount_atomic),
            asset: assets.data?.find((a) => a.id === o.asset_id) ?? null,
          })),
      })),
    };
  });
export const readEdition = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ versionId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const r = await context.supabase.rpc("read_research_version", { _version_id: data.versionId });
    if (r.error) throw new Error("Could not load this research edition.");
    return r.data?.[0] ?? null;
  });

export const createResearchListing = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) =>
    z
      .object({
        versionId: z.string().uuid(),
        offerId: z.string().uuid(),
        thesisId: z.string().uuid(),
        summary: z.string().max(1000),
        content: z.string().trim().min(40).max(50000),
        description: z.string().trim().min(1).max(1000),
        amountAtomic: z.string().regex(/^[1-9][0-9]{0,15}$/),
      })
      .strict()
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const { splitResearchPayment } = await import("./escrow-accounting");
    splitResearchPayment(data.amountAtomic);
    const r = await context.supabase.rpc("create_research_listing", {
      _version_id: data.versionId,
      _offer_id: data.offerId,
      _thesis_id: data.thesisId,
      _summary: data.summary,
      _content: data.content,
      _description: data.description,
      _amount_atomic: data.amountAtomic,
    });
    if (r.error)
      throw new Error(
        "Could not publish this edition. Retry with the same content; original theses and existing editions cannot be edited.",
      );
    return { offerId: z.string().uuid().parse(r.data) };
  });

export const pendingCheckouts = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { commerceSession } = await import("./commerce-session.server");
    const session = await commerceSession(context);
    const { commerceDb } = await import("./checkout.server");
    return z.array(z.object({ intentId: z.string().uuid(), signature: z.string() })).parse(
      await commerceDb("checkout_pending", {
        _user_id: session.userId,
        _session_id: session.sessionId,
      }),
    );
  });
