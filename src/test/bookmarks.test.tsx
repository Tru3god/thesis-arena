import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { SaveThesisButton } from "@/components/save-thesis-button";
const state = vi.hoisted(() => ({
  user: null as null | { id: string },
  saved: false,
  failed: false,
  writeError: false,
  select: vi.fn(),
  upsert: vi.fn(),
  remove: vi.fn(),
}));
vi.mock("@/hooks/use-session", () => ({
  useSession: () => ({ user: state.user, ready: true, profile: state.user }),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to }: { children: ReactNode; to: string }) => <a href={to}>{children}</a>,
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: (column: string, value: string) => {
          state.select(column, value);
          return {
            eq: () => ({
              maybeSingle: async () => ({
                data: state.saved ? { id: "saved-row" } : null,
                error: state.failed ? { message: "offline" } : null,
              }),
            }),
          };
        },
      }),
      upsert: async (row: unknown, options: unknown) => {
        state.upsert(row, options);
        if (!state.writeError) state.saved = true;
        return { error: state.writeError ? { message: "offline" } : null };
      },
      delete: () => ({
        eq: (column: string, value: string) => {
          state.remove(column, value);
          return {
            eq: async () => {
              if (!state.writeError) state.saved = false;
              return { error: state.writeError ? { message: "offline" } : null };
            },
          };
        },
      }),
    }),
  },
}));
function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const node = () => (
    <QueryClientProvider client={client}>
      <SaveThesisButton thesisId="thesis-uuid" slug="thesis-slug" />
    </QueryClientProvider>
  );
  return { ...render(node()), client, node };
}
afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  state.user = { id: "alice" };
  state.saved = false;
  state.failed = false;
  state.writeError = false;
});
describe("Private bookmarks", () => {
  it("saves once, refreshes other controls and the private feed, then removes", async () => {
    const { client } = show();
    const invalidation = vi.spyOn(client, "invalidateQueries");
    const button = await screen.findByRole("button", { name: "Save thesis" });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    const saved = await screen.findByRole("button", { name: "Saved thesis" });
    await waitFor(() => expect(saved).toBeEnabled());
    expect(state.upsert).toHaveBeenCalledWith(
      { user_id: "alice", thesis_id: "thesis-uuid" },
      { onConflict: "user_id,thesis_id", ignoreDuplicates: true },
    );
    expect(invalidation).toHaveBeenCalledWith({ queryKey: ["saved-thesis", "alice"] });
    expect(invalidation).toHaveBeenCalledWith({ queryKey: ["saved-theses", "alice"] });
    fireEvent.click(saved);
    expect(await screen.findByRole("button", { name: "Save thesis" })).toBeInTheDocument();
    expect(state.remove).toHaveBeenCalledWith("user_id", "alice");
  });
  it("never reveals cached saved state after logout", async () => {
    state.saved = true;
    const view = show();
    await screen.findByRole("button", { name: "Saved thesis" });
    state.user = null;
    view.rerender(view.node());
    expect(screen.getByRole("link", { name: "Sign in to save" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Saved thesis" })).not.toBeInTheDocument();
  });
  it("keeps the current state and gives a useful error on failed writes", async () => {
    state.writeError = true;
    show();
    const button = await screen.findByRole("button", { name: "Save thesis" });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not save this change");
    expect(screen.getByRole("button", { name: "Save thesis" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });
  it("provides retry rather than treating a failed lookup as unsaved", async () => {
    state.failed = true;
    show();
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load your saved status");
    expect(screen.getByRole("button", { name: "Save thesis" })).toBeDisabled();
  });
});
