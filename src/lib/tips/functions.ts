import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { walletResult } from "@/lib/wallet/errors";
import type { WalletContext } from "@/lib/wallet/identity.server";
import { tipInput, profileTipInput } from "./input";

export const prepareThesisTip = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => tipInput.parse(input))
  .handler(({ data, context }) =>
    walletResult(async () => {
      const { prepareTip } = await import("./service.server");
      return prepareTip(context as WalletContext, data);
    }),
  );
export const verifyThesisTip = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        signature: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{64,88}$/),
      })
      .strict()
      .parse(input),
  )
  .handler(({ data, context }) =>
    walletResult(async () => {
      const { checkTip } = await import("./service.server");
      return checkTip(context as WalletContext, data.id, data.signature);
    }),
  );

export const prepareProfileTip = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: unknown) => profileTipInput.parse(input))
  .handler(({ data, context }) =>
    walletResult(async () => {
      const { prepareTip } = await import("./service.server");
      return prepareTip(context as WalletContext, data);
    }),
  );
