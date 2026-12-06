import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { WalletContext } from "./identity.server";
import { memoCheckSchema } from "./memo-check";

export const prepareWalletMemoCheck = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { prepareMemoCheck, memoCheckResult } = await import("./memo-check.server");
    return memoCheckResult("prepare", async () => {
      const { ownedWallet } = await import("./identity.server");
      return prepareMemoCheck(await ownedWallet(context as WalletContext, "solana"));
    });
  });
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
  .handler(async ({ context, data }) => {
    const { verifyMemoCheck, memoCheckResult } = await import("./memo-check.server");
    return memoCheckResult("verify", async () => {
      const { ownedWallet } = await import("./identity.server");
      return verifyMemoCheck(
        await ownedWallet(context as WalletContext, "solana"),
        data.signature,
        data.memo,
      );
    });
  });
