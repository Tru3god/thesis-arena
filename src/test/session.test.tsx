import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { User } from "@supabase/supabase-js";
import { SessionProvider, useSession } from "@/hooks/use-session";

const auth = vi.hoisted(() => ({
  getUser: vi.fn(),
  subscribe: vi.fn(),
  from: vi.fn(),
  unsubscribe: vi.fn(),
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { auth: { getUser: auth.getUser, onAuthStateChange: auth.subscribe }, from: auth.from },
}));

function Consumer({ label }: { label: string }) {
  const { user, profile, ready, error } = useSession();
  return (
    <div data-testid={label}>
      {JSON.stringify({ user: user?.id ?? null, profile: profile?.id ?? null, ready, error })}
    </div>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  auth.subscribe.mockReturnValue({ data: { subscription: { unsubscribe: auth.unsubscribe } } });
});
afterEach(cleanup);

describe("shared session state", () => {
  it("uses one subscription and profile lookup for multiple consumers", async () => {
    auth.getUser.mockResolvedValue({ data: { user: { id: "alice" } }, error: null });
    auth.from.mockReturnValue({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: { id: "alice", username: "alice", display_name: "Alice" },
            error: null,
          }),
        }),
      }),
    });
    render(
      <SessionProvider>
        <Consumer label="header" />
        <Consumer label="page" />
      </SessionProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("page")).toHaveTextContent('"ready":true'));
    expect(screen.getByTestId("header").textContent).toBe(screen.getByTestId("page").textContent);
    expect(auth.subscribe).toHaveBeenCalledTimes(1);
    expect(auth.from).toHaveBeenCalledTimes(1);
  });
  it("discards a delayed profile response after sign-out", async () => {
    let finish!: (value: unknown) => void;
    auth.getUser.mockResolvedValue({ data: { user: { id: "alice" } }, error: null });
    auth.from.mockReturnValue({
      select: () => ({
        eq: () => ({
          maybeSingle: () =>
            new Promise((resolve) => {
              finish = resolve;
            }),
        }),
      }),
    });
    render(
      <SessionProvider>
        <Consumer label="page" />
      </SessionProvider>,
    );
    await waitFor(() => expect(auth.from).toHaveBeenCalled());
    const notify = auth.subscribe.mock.calls[0]![0] as (
      event: string,
      session: { user: User } | null,
    ) => void;
    act(() => notify("SIGNED_OUT", null));
    await waitFor(() => expect(screen.getByTestId("page")).toHaveTextContent('"ready":true'));
    await act(async () => {
      finish({ data: { id: "alice", username: "alice", display_name: "Alice" }, error: null });
    });
    expect(screen.getByTestId("page")).toHaveTextContent('"user":null,"profile":null');
  });
  it("shows profile read failures instead of requiring a new profile", async () => {
    auth.getUser.mockResolvedValue({ data: { user: { id: "alice" } }, error: null });
    auth.from.mockReturnValue({
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: null, error: new Error("offline") }) }),
      }),
    });
    render(
      <SessionProvider>
        <Consumer label="page" />
      </SessionProvider>,
    );
    await waitFor(() =>
      expect(screen.getByTestId("page")).toHaveTextContent("Could not load your profile"),
    );
  });
});
