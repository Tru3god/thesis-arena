/** Prepared USDC commerce policy. Not activated by importing this module.
 * Existing quotes/receipts/renewal permissions must retain their saved policy.
 * Network fees, account rent and ordinary wallet transfers are outside this policy.
 */
export const COMMERCE_FEE_POLICY = "usdc-1pct-cap-0.10-v1" as const;
export const COMMERCE_FEE_BPS = 100;
export const COMMERCE_FEE_CAP_ATOMIC = 100_000n;
const MAX_USDC_ATOMIC = 9_007_199_254_740_991n;

function amount(value: string): bigint {
  if (!/^[1-9][0-9]{0,15}$/.test(value)) throw new Error("Invalid USDC atomic amount.");
  const result = BigInt(value);
  if (result > MAX_USDC_ATOMIC) throw new Error("USDC atomic amount exceeds supported range.");
  return result;
}

/** One fee cap per tip, purchase or successfully paid subscription period. */
export function commercePaymentSplit(grossAtomic: string) {
  const gross = amount(grossAtomic);
  const percent = gross / 100n;
  const platform = percent < COMMERCE_FEE_CAP_ATOMIC ? percent : COMMERCE_FEE_CAP_ATOMIC;
  return {
    feePolicy: COMMERCE_FEE_POLICY,
    grossAtomic: gross.toString(),
    creatorAtomic: (gross - platform).toString(),
    platformAtomic: platform.toString(),
    platformFeeBps: COMMERCE_FEE_BPS,
    platformFeeCapAtomic: COMMERCE_FEE_CAP_ATOMIC.toString(),
  };
}

/** Shares one bounty-wide cap over original gross slots, matching the mainnet contract.
 * Charge a slot's fee only when paid. Refund an unused slot's entire gross amount.
 */
export function commerceBountySplits(grossSlots: readonly string[]) {
  if (!grossSlots.length || grossSlots.length > 50) throw new Error("Choose 1–50 slots.");
  const slots = grossSlots.map(amount);
  const total = slots.reduce((sum, gross) => sum + gross, 0n);
  if (total < 1_000_000n || total > 1_000_000_000_000n)
    throw new Error("Unsupported bounty budget.");
  return slots.map((gross) => {
    const percent = gross / 100n;
    const share = (gross * COMMERCE_FEE_CAP_ATOMIC) / total;
    const platform = percent < share ? percent : share;
    return {
      feePolicy: COMMERCE_FEE_POLICY,
      grossAtomic: gross.toString(),
      creatorAtomic: (gross - platform).toString(),
      platformAtomic: platform.toString(),
      platformFeeBps: COMMERCE_FEE_BPS,
      platformFeeCapAtomic: COMMERCE_FEE_CAP_ATOMIC.toString(),
    };
  });
}

export const LEGACY_PAYMENT_FEE_POLICY = "legacy-10pct" as const;
export type PaymentFeePolicy = typeof COMMERCE_FEE_POLICY | typeof LEGACY_PAYMENT_FEE_POLICY;
/** Use the saved policy for old authorisations; never infer it from today's default. */
export function savedPaymentSplit(grossAtomic: string, policy: PaymentFeePolicy) {
  if (policy === COMMERCE_FEE_POLICY) return commercePaymentSplit(grossAtomic);
  if (policy !== LEGACY_PAYMENT_FEE_POLICY) throw new Error("Unknown payment fee policy.");
  const gross = amount(grossAtomic),
    platform = gross / 10n;
  return {
    grossAtomic,
    creatorAtomic: (gross - platform).toString(),
    platformAtomic: platform.toString(),
  };
}
