// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
const request = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-start/server", () => ({ getRequest: request }));
import { tipSetting } from "./env.server";
import { treasuryAddress } from "./chain.server";
const treasury = "7Zc3zMPHM2poKCosBLGbKiXTtdpZ1r5dVhyy5iBe16ZL";
afterEach(() => {
  vi.unstubAllEnvs();
  request.mockReset();
});
it("loads both tip settings from Cloudflare with no process variables", () => {
  vi.stubEnv("THESIS_TIPS_ENABLED", "");
  vi.stubEnv("THESIS_TIPS_SOLANA_TREASURY", "");
  request.mockReturnValue({
    runtime: {
      cloudflare: {
        env: {
          THESIS_TIPS_ENABLED: " true ",
          THESIS_TIPS_SOLANA_TREASURY: ` ${treasury} `,
        },
      },
    },
  });
  expect(treasuryAddress()).toBe(treasury);
});
it("honors runtime disablement over an old process setting without caching", () => {
  vi.stubEnv("THESIS_TIPS_ENABLED", "true");
  request.mockReturnValue({ runtime: { cloudflare: { env: { THESIS_TIPS_ENABLED: "false" } } } });
  expect(() => treasuryAddress()).toThrow("THESIS_TIPS_ENABLED");
  request.mockReturnValue({ runtime: { cloudflare: { env: { THESIS_TIPS_ENABLED: "true" } } } });
  expect(tipSetting("THESIS_TIPS_ENABLED")).toBe("true");
});
it("keeps Node fallback and reports missing or invalid treasury separately", () => {
  request.mockImplementation(() => {
    throw new Error("No request");
  });
  vi.stubEnv("THESIS_TIPS_ENABLED", "true");
  vi.stubEnv("THESIS_TIPS_SOLANA_TREASURY", "");
  expect(() => treasuryAddress()).toThrow("missing");
  vi.stubEnv("THESIS_TIPS_SOLANA_TREASURY", "not-an-address");
  expect(() => treasuryAddress()).toThrow("valid Solana");
  vi.stubEnv("THESIS_TIPS_SOLANA_TREASURY", treasury);
  expect(treasuryAddress()).toBe(treasury);
});
it("fails closed for empty or non-string runtime bindings", () => {
  vi.stubEnv("THESIS_TIPS_ENABLED", "true");
  for (const value of ["", {}, true]) {
    request.mockReturnValue({ runtime: { cloudflare: { env: { THESIS_TIPS_ENABLED: value } } } });
    expect(() => treasuryAddress()).toThrow("THESIS_TIPS_ENABLED");
  }
});
