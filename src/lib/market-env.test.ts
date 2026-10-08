// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
const request = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-start/server", () => ({ getRequest: request }));
import { marketConfig } from "./market-env.server";
afterEach(() => {
  request.mockReset();
  vi.unstubAllEnvs();
});
it("reads current request bindings and observes changes without restarting", () => {
  request.mockReturnValueOnce({
    runtime: { cloudflare: { env: { COINMARKETCAP_API_KEY: " first " } } },
  });
  request.mockReturnValueOnce({
    runtime: { cloudflare: { env: { COINMARKETCAP_API_KEY: "second" } } },
  });
  expect(marketConfig().cmcKey).toBe("first");
  expect(marketConfig().cmcKey).toBe("second");
});
it("keeps Node environment support without an active request", () => {
  request.mockImplementation(() => {
    throw new Error("no request");
  });
  vi.stubEnv("COINGECKO_DEMO_API_KEY", " demo ");
  expect(marketConfig().demoKey).toBe("demo");
});
