export class WalletFault extends Error {}
export type WalletResult<T> = { ok: true; value: T } | { ok: false; error: string };
export async function walletResult<T>(fn: () => Promise<T>): Promise<WalletResult<T>> {
  try {
    return { ok: true, value: await fn() };
  } catch (e) {
    return {
      ok: false,
      error:
        e instanceof WalletFault
          ? e.message
          : "Wallet request could not be completed. Check your connection and wallet configuration, then try again.",
    };
  }
}
