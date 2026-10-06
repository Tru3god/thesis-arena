import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { walletResult, WalletFault } from "./errors";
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
export const requestWalletReauth = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(({ context }) =>
    walletResult(async () => {
      const { activeUser } = await import("./identity.server"),
        { publicClient } = await import("../thesis-db.server");
      const user = await activeUser(contextOf(context));
      const result = await publicClient().auth.signInWithOtp({
        email: user.email!,
        options: { shouldCreateUser: false },
      });
      if (result.error)
        throw new WalletFault("Could not send a verification code. Wait a minute and try again.");
      return { sent: true };
    }),
  );
export const verifyWalletReauth = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((v: unknown) =>
    z
      .object({ code: z.string().regex(/^\d{6,10}$/) })
      .strict()
      .parse(v),
  )
  .handler(({ data, context }) =>
    walletResult(async () => {
      const { activeUser } = await import("./identity.server"),
        { publicClient } = await import("../thesis-db.server");
      const user = await activeUser(contextOf(context)),
        client = publicClient();
      const result = await client.auth.verifyOtp({
        email: user.email!,
        token: data.code,
        type: "email",
      });
      if (result.error || result.data.user?.id !== context.userId || !result.data.session)
        throw new WalletFault("Verification code is invalid or expired. Request a new code.");
      // This isolated verification session is never sent to the browser or stored by THESIS.
      await client.auth.signOut({ scope: "local" });
      await activeUser(contextOf(context));
      return { userId: context.userId, expires: Date.now() + 120000 };
    }),
  );
