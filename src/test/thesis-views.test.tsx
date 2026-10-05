import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { useThesisView } from "@/hooks/use-thesis-view";
import { ThesisViewCount } from "@/components/thesis-view-count";
import { anonymousViewerId, isPublicThesis } from "@/lib/thesis-views";
import type { Thesis } from "@/lib/theses";
const state = vi.hoisted(() => ({
  ready: false,
  user: null as { id: string } | null,
  error: "",
  rpc: vi.fn(),
}));
vi.mock("@/hooks/use-session", () => ({ useSession: () => state }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: state.rpc } }));
const thesis = {
  id: "thesis-slug",
  uuid: "11111111-1111-4111-8111-111111111111",
  viewCount: 0,
} as Thesis;
function setup(t = thesis) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(["thesis", t.id], { thesis: t, updates: [], comments: [], related: [] });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return { ...renderHook(() => useThesisView(t, t.id), { wrapper }), client };
}
beforeEach(() => {
  vi.clearAllMocks();
  state.ready = false;
  state.user = null;
  state.error = "";
  state.rpc.mockResolvedValue({ data: 1, error: null });
});
afterEach(cleanup);
it("waits for auth readiness and records a verified account without trusting a supplied account ID", async () => {
  const result = setup();
  expect(state.rpc).not.toHaveBeenCalled();
  state.ready = true;
  state.user = { id: "real-account" };
  result.rerender();
  await waitFor(() =>
    expect(state.rpc).toHaveBeenCalledWith("record_thesis_view", { _thesis_id: thesis.uuid }),
  );
  await waitFor(() =>
    expect(
      result.client.getQueryData<{ thesis: Thesis }>(["thesis", thesis.id])?.thesis.viewCount,
    ).toBe(1),
  );
});
it("does not record anonymous views after a failed session verification", () => {
  state.ready = true;
  state.error = "Could not verify your session";
  setup();
  expect(state.rpc).not.toHaveBeenCalled();
});
it("reuses the anonymous browser identity across repeated opens", async () => {
  state.ready = true;
  const first = setup();
  await waitFor(() => expect(state.rpc).toHaveBeenCalledOnce());
  const viewer = state.rpc.mock.calls[0]![1]._viewer_id;
  expect(viewer).toMatch(/^[0-9a-f-]{36}$/);
  first.unmount();
  setup();
  await waitFor(() => expect(state.rpc).toHaveBeenCalledTimes(2));
  expect(state.rpc.mock.calls[1]![1]._viewer_id).toBe(viewer);
});
it("keeps reading usable when the analytics RPC fails", async () => {
  state.ready = true;
  state.rpc.mockResolvedValue({ data: null, error: { message: "not deployed" } });
  const result = setup();
  await waitFor(() => expect(state.rpc).toHaveBeenCalledOnce());
  expect(
    result.client.getQueryData<{ thesis: Thesis }>(["thesis", thesis.id])?.thesis.viewCount,
  ).toBe(0);
});
it("never records local demos or sample records", () => {
  state.ready = true;
  setup({ ...thesis, local: true });
  setup({ ...thesis, demo: true });
  expect(state.rpc).not.toHaveBeenCalled();
  expect(isPublicThesis({})).toBe(false);
});
it("distinguishes a database zero from unavailable counts and hides sample counters", () => {
  const view = render(<ThesisViewCount thesis={thesis} />);
  expect(view.getByLabelText("0 views")).toBeInTheDocument();
  view.rerender(<ThesisViewCount thesis={{ ...thesis, viewCount: null }} />);
  expect(view.getByLabelText("View count unavailable")).toBeInTheDocument();
  view.rerender(<ThesisViewCount thesis={{ ...thesis, viewCount: 1284 }} />);
  expect(view.getByLabelText("1,284 views")).toBeInTheDocument();
  view.rerender(<ThesisViewCount thesis={{ ...thesis, demo: true }} />);
  expect(view.container).toBeEmptyDOMElement();
});
it("keeps a tab identity when local storage is blocked", () => {
  const storage = {
    getItem() {
      throw new Error("Blocked");
    },
    setItem() {
      throw new Error("Blocked");
    },
  };
  const first = anonymousViewerId(storage);
  expect(anonymousViewerId(storage)).toBe(first);
});
it("uses an existing valid persistent UUID, replacing corrupt storage", () => {
  const stored = "77777777-7777-4777-8777-777777777777";
  const storage = { getItem: vi.fn(() => stored), setItem: vi.fn() };
  expect(anonymousViewerId(storage)).toBe(stored);
  storage.getItem.mockReturnValue("corrupt");
  const id = anonymousViewerId(storage);
  expect(storage.setItem).toHaveBeenCalledWith("thesis:anonymous-viewer:v1", id);
  expect(id).toMatch(/^[0-9a-f-]{36}$/);
});
