import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { walletResult } from "./errors";
import type { WalletContext } from "./identity.server";
import { memoCheckSchema } from "./memo-check";

export const prepareWalletMemoCheck = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(({ context }) =>
    walletResult(async () => {
      const { ownedWallet } = await import("./identity.server");
      const { prepareMemoCheck } = await import("./memo-check.server");
      return prepareMemoCheck(await ownedWallet(context as WalletContext, "solana"));
    }),
  );
export const verifyWalletMemoCheck = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((v: unknown) =>
    z
      .object({
        signature: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{64,88}$/),
        memo: memoCheckSchema.shape.memo,
      })
      .strict()
      .parse(v),
  )
  .handler(({ context, data }) =>
    walletResult(async () => {
      const { ownedWallet } = await import("./identity.server");
      const { verifyMemoCheck } = await import("./memo-check.server");
      return verifyMemoCheck(
        await ownedWallet(context as WalletContext, "solana"),
        data.signature,
        data.memo,
      );
    }),
  );
