import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { walletResult } from "@/lib/wallet/errors";
import type { WalletContext } from "@/lib/wallet/identity.server";
const input = z.object({ subscriptionId: z.string().uuid() }).strict();
export const readRenewalStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => input.parse(d))
  .handler(({ data, context }) =>
    walletResult(async () => {
      const { readRenewal } = await import("./service.server");
      return readRenewal(context as WalletContext, data.subscriptionId);
    }),
  );
export const prepareRenewalConsent = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) =>
    input
      .extend({
        requestId: z.string().uuid(),
        acknowledgement: z.literal("monthly-solana-usdc-v1"),
      })
      .strict()
      .parse(d),
  )
  .handler(({ data, context }) =>
    walletResult(async () => {
      const { prepareRenewal } = await import("./service.server");
      return prepareRenewal(context as WalletContext, data.subscriptionId, data.requestId);
    }),
  );
export const confirmRenewalConsent = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => input.parse(d))
  .handler(({ data, context }) =>
    walletResult(async () => {
      const { confirmRenewal } = await import("./service.server");
      return confirmRenewal(context as WalletContext, data.subscriptionId);
    }),
  );
export const stopRenewalConsent = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => input.parse(d))
  .handler(({ data, context }) =>
    walletResult(async () => {
      const { stopRenewal } = await import("./service.server");
      return stopRenewal(context as WalletContext, data.subscriptionId);
    }),
  );
