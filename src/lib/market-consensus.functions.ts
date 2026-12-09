import { createServerFn } from "@tanstack/react-start";
import { consensusInputSchema } from "./market-consensus";

export const getMarketConsensus = createServerFn({ method: "GET" })
  .validator((input: unknown) => consensusInputSchema.parse(input))
  .handler(async ({ data }) => {
    const { publicClient } = await import("./thesis-db.server");
    const { readMarketConsensus } = await import("./market-consensus.server");
    return readMarketConsensus(publicClient(), data);
  });
