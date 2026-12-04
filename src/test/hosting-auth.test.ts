import { afterEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  direct: vi.fn(),
  broker: vi.fn(),
  setSession: vi.fn(),
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      signInWithOAuth: mocks.direct,
      setSession: mocks.setSession,
    },
  },
}));
vi.mock("@lovable.dev/cloud-auth-js", () => ({
  createLovableAuth: () => ({ signInWithOAuth: mocks.broker }),
}));
import { lovable } from "@/integrations/lovable";
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});
describe("hosting authentication adapter", () => {
  it("uses Supabase and preserves the callback on independent hosting", async () => {
    vi.stubEnv("VITE_AUTH_PROVIDER", "supabase");
    mocks.direct.mockResolvedValue({ error: null });
    await lovable.auth.signInWithOAuth("google", {
      redirect_uri: "https://example.com/auth?next=%2Fwallet",
    });
    expect(mocks.direct).toHaveBeenCalledWith({
      provider: "google",
      options: { redirectTo: "https://example.com/auth?next=%2Fwallet" },
    });
    expect(mocks.broker).not.toHaveBeenCalled();
    expect(mocks.setSession).not.toHaveBeenCalled();
  });
  it("keeps the existing editor flow when direct auth is not selected", async () => {
    vi.stubEnv("VITE_AUTH_PROVIDER", "");
    mocks.broker.mockResolvedValue({ redirected: true });
    await lovable.auth.signInWithOAuth("google");
    expect(mocks.broker).toHaveBeenCalledOnce();
    expect(mocks.direct).not.toHaveBeenCalled();
  });
});
