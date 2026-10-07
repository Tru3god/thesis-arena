import { afterEach, expect, it, vi } from "vitest";
const request = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-start/server", () => ({ getRequest: request }));
import { historyApiKey } from "./history-env.server";
afterEach(() => {
  vi.unstubAllEnvs();
  request.mockReset();
});
it("reads Cloudflare request bindings when process.env is missing", () => {
  vi.stubEnv("ETHERSCAN_API_KEY", "");
  request.mockReturnValue({
    runtime: { cloudflare: { env: { ETHERSCAN_API_KEY: "fixture-cloud" } } },
  });
  expect(historyApiKey()).toBe("fixture-cloud");
});
it("does not cache a previous request's binding", () => {
  request.mockReturnValueOnce({ runtime: { cloudflare: { env: { ETHERSCAN_API_KEY: "first" } } } });
  request.mockReturnValueOnce({
    runtime: { cloudflare: { env: { ETHERSCAN_API_KEY: "second" } } },
  });
  expect(historyApiKey()).toBe("first");
  expect(historyApiKey()).toBe("second");
});
it("preserves Node environment support", () => {
  request.mockImplementation(() => {
    throw new Error("No request");
  });
  vi.stubEnv("ETHERSCAN_API_KEY", " fixture-node ");
  expect(historyApiKey()).toBe("fixture-node");
});
it("treats empty and non-string bindings as unavailable", () => {
  vi.stubEnv("ETHERSCAN_API_KEY", " ");
  request.mockReturnValue({ runtime: { cloudflare: { env: { ETHERSCAN_API_KEY: {} } } } });
  expect(historyApiKey()).toBeUndefined();
});
