import { z } from "zod";
import { parseCgReference } from "../../supabase/functions/automatic-settlement/coingecko";
import { recordedSettlementClose } from "./settlement-display";
const schema = z.object({
  record: z.object({
    target_price: z.number().positive(),
    position: z.enum(["Bullish", "Bearish"]),
    created_at: z.string(),
    expires_at: z.string(),
    prediction_outcome: z.enum(["correct", "incorrect", "void"]).nullable(),
    resolution_verified_at: z.string().nullable(),
    resolution_source: z.string().nullable(),
    resolution_accuracy_eligible: z.boolean().nullable(),
  }),
  automatic: z.object({
    rule: z.enum(["cg_reach_close", "cg_deadline_close"]),
    provider: z.literal("coingecko"),
    reference: z.unknown().transform(parseCgReference),
    state: z.string().nullable(),
    note: z.string().nullable(),
    checkedAt: z.string().nullable(),
    nextCheck: z.string().nullable(),
  }),
  receipt: z
    .object({
      source: z.string(),
      outcome: z.string().nullable(),
      range_start: z.string(),
      range_end: z.string(),
      candle_format: z.string().nullable(),
      candles: z.array(z.array(z.number().finite())).max(999),
    })
    .nullable(),
});
/** Minimise the private response: the browser needs a deciding close, not the raw candle batch. */
export function protectedSettlement(value: unknown) {
  const data = schema.parse(value);
  const verifiedClose = recordedSettlementClose(data.record, data.automatic, data.receipt);
  return {
    record: data.record,
    automatic: data.automatic,
    verifiedClose,
    evidenceUnavailable: !!data.record.resolution_verified_at && !verifiedClose,
  };
}
export type ProtectedSettlement = ReturnType<typeof protectedSettlement>;
