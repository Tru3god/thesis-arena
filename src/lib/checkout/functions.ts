import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { walletResult } from "@/lib/wallet/errors";
import type { WalletContext } from "@/lib/wallet/identity.server";
import { checkoutInput } from "./input";
export const prepareResearchCheckout = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => checkoutInput.parse(d))
  .handler(({ data, context }) =>
    walletResult(async () => {
      const { prepareResearchPayment } = await import("./service.server");
      return prepareResearchPayment(context as WalletContext, data);
    }),
  );
export const checkResearchCheckout = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        signature: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{64,88}$/),
      })
      .strict()
      .parse(d),
  )
  .handler(({ data, context }) =>
    walletResult(async () => {
      const { verifyResearchPayment } = await import("./service.server");
      return verifyResearchPayment(context as WalletContext, data.id, data.signature);
    }),
  );
export const readResearchCheckout = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: unknown) => z.object({ id: z.string().uuid() }).strict().parse(d))
  .handler(({ data, context }) =>
    walletResult(async () => {
      const { readResearchPayment } = await import("./service.server");
      return readResearchPayment(context as WalletContext, data.id);
    }),
  );
