import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { walletResult } from "./errors";
import { NETWORKS, networkNames } from "./networks";
import type { WalletContext } from "./identity.server";
const net = z.enum(
  networkNames as [(typeof networkNames)[number], ...(typeof networkNames)[number][]],
);
const contextOf = (c: unknown) => c as WalletContext;
const input = z.object({ network: net }).strict();
export const syncWallets = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(({ context }) =>
    walletResult(async () => {
      const { providerWallets } = await import("./identity.server");
      return providerWallets(contextOf(context));
    }),
  );
export const walletBalances = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((v: unknown) =>
    input.extend({ tokens: z.array(z.string().regex(/^0x[0-9a-fA-F]{40}$/)).max(20) }).parse(v),
  )
  .handler(({ data, context }) =>
    walletResult(async () => {
      const { ownedWallet } = await import("./identity.server"),
        { balances } = await import("./chain.server");
      return balances(
        data.network,
        await ownedWallet(contextOf(context), NETWORKS[data.network].family),
        data.tokens,
      );
    }),
  );
export const walletHistory = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((v: unknown) => input.parse(v))
  .handler(({ data, context }) =>
    walletResult(async () => {
      const { ownedWallet } = await import("./identity.server"),
        { history } = await import("./chain.server");
      return history(
        data.network,
        await ownedWallet(contextOf(context), NETWORKS[data.network].family),
      );
    }),
  );
export const quoteTransfer = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((v: unknown) =>
    input
      .extend({
        asset: z.string().min(1).max(100),
        recipient: z.string().min(1).max(100),
        amount: z.string().min(1).max(80),
      })
      .parse(v),
  )
  .handler(({ data, context }) =>
    walletResult(async () => {
      const { ownedWallet } = await import("./identity.server"),
        { quote } = await import("./chain.server");
      return quote(data, await ownedWallet(contextOf(context), NETWORKS[data.network].family));
    }),
  );
export const walletTransactionStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((v: unknown) =>
    input
      .extend({ hash: z.string().regex(/^(0x[0-9a-fA-F]{64}|[1-9A-HJ-NP-Za-km-z]{64,88})$/) })
      .parse(v),
  )
  .handler(({ data, context }) =>
    walletResult(async () => {
      const { ownedWallet } = await import("./identity.server"),
        { transactionStatus } = await import("./chain.server");
      return transactionStatus(
        data.network,
        await ownedWallet(contextOf(context), NETWORKS[data.network].family),
        data.hash,
      );
    }),
  );

export const walletCashBalance = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((v: unknown) =>
    z
      .object({
        tokens: z
          .object({
            solana: z.array(z.string()).max(0).optional(),
            ethereum: z
              .array(z.string().regex(/^0x[0-9a-fA-F]{40}$/))
              .max(20)
              .optional(),
            base: z
              .array(z.string().regex(/^0x[0-9a-fA-F]{40}$/))
              .max(20)
              .optional(),
            bnb: z
              .array(z.string().regex(/^0x[0-9a-fA-F]{40}$/))
              .max(20)
              .optional(),
            polygon: z
              .array(z.string().regex(/^0x[0-9a-fA-F]{40}$/))
              .max(20)
              .optional(),
          })
          .strict(),
      })
      .strict()
      .parse(v),
  )
  .handler(({ data, context }) =>
    walletResult(async () => {
      const { ownedWallet } = await import("./identity.server");
      const { walletPortfolio } = await import("./portfolio.server");
      const ctx = contextOf(context);
      const [ethereum, solana] = await Promise.all([
        ownedWallet(ctx, "ethereum"),
        ownedWallet(ctx, "solana"),
      ]);
      return walletPortfolio({ ethereum, solana }, data.tokens);
    }),
  );
