import { QueryClient } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { routeTree } from "@/routeTree.gen";

const state = vi.hoisted(() => ({
  profile: null as null | {
    id: string;
    username: string;
    display_name: string;
    onboarding_completed: boolean;
  },
  insert: vi.fn(),
  update: vi.fn(),
  eq: vi.fn(),
  select: vi.fn(),
  single: vi.fn(),
  setProfile: vi.fn(),
}));
vi.mock("@/hooks/use-session", () => ({
  SessionProvider: ({ children }: { children: ReactNode }) => children,
  useSession: () => ({
    user: { id: "current-user" },
    profile: state.profile,
    ready: true,
    error: "",
    retry: vi.fn(),
    setProfile: state.setProfile,
  }),
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => ({ insert: state.insert, update: state.update }),
    auth: { signOut: vi.fn() },
  },
}));
vi.mock("@/lib/thesis-db.functions", () => ({
  publishThesis: vi.fn(),
  thesisPageQuery: () => ({
    queryKey: ["theses", "page"],
    queryFn: async () => ({ theses: [], hasMore: false }),
  }),
  thesesQuery: () => ({ queryKey: ["theses"], queryFn: async () => [] }),
  thesisDetailQuery: () => ({ queryKey: ["thesis"], queryFn: async () => null }),
  myThesesQuery: () => ({ queryKey: ["my-theses"], queryFn: async () => [] }),
}));
function showAuth() {
  const router = createRouter({
    routeTree,
    context: { queryClient: new QueryClient({ defaultOptions: { queries: { retry: false } } }) },
    history: createMemoryHistory({ initialEntries: ["/auth"] }),
  });
  return render(<RouterProvider router={router} />);
}
beforeEach(() => {
  vi.clearAllMocks();
  state.profile = null;
  state.insert.mockReturnValue({ select: state.select });
  state.update.mockReturnValue({ eq: state.eq });
  state.eq.mockReturnValue({ select: state.select });
  state.select.mockReturnValue({ single: state.single });
  state.single.mockResolvedValue({
    data: {
      id: "current-user",
      username: "chosen_name",
      display_name: "Chosen name",
      onboarding_completed: true,
    },
    error: null,
  });
});
afterEach(cleanup);
async function claimName() {
  fireEvent.change(await screen.findByLabelText("USERNAME"), { target: { value: "chosen_name" } });
  fireEvent.change(screen.getByLabelText("DISPLAY NAME"), { target: { value: "Chosen name" } });
  fireEvent.click(screen.getByRole("button", { name: "Create profile" }));
}
describe("profile onboarding across the additive database migration", () => {
  it("updates an automatic profile instead of inserting a duplicate account", async () => {
    state.profile = {
      id: "current-user",
      username: "user_generated",
      display_name: "THESIS member",
      onboarding_completed: false,
    };
    showAuth();
    await claimName();
    await waitFor(() => expect(state.setProfile).toHaveBeenCalled());
    expect(state.update).toHaveBeenCalledWith({
      username: "chosen_name",
      display_name: "Chosen name",
      onboarding_completed: true,
    });
    expect(state.eq).toHaveBeenCalledWith("id", "current-user");
    expect(state.insert).not.toHaveBeenCalled();
  });
  it("keeps the old profile creation path usable before the migration", async () => {
    showAuth();
    await claimName();
    await waitFor(() => expect(state.setProfile).toHaveBeenCalled());
    expect(state.insert).toHaveBeenCalledWith({
      id: "current-user",
      username: "chosen_name",
      display_name: "Chosen name",
    });
    expect(state.update).not.toHaveBeenCalled();
  });
  it("retains the name-choice form when a username is already taken", async () => {
    state.profile = {
      id: "current-user",
      username: "user_generated",
      display_name: "THESIS member",
      onboarding_completed: false,
    };
    state.single.mockResolvedValue({ data: null, error: { code: "23505" } });
    showAuth();
    await claimName();
    expect(await screen.findByText("That username is taken.")).toBeInTheDocument();
    expect(screen.getByLabelText("USERNAME")).toHaveValue("chosen_name");
    expect(state.setProfile).not.toHaveBeenCalled();
  });
});
