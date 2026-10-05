import { useEffect, useState } from "react";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { Dispatch, SetStateAction } from "react";
import { EmbeddedWalletBoundary } from "./embedded-wallet-boundary";
import { useEmbeddedWallet, type EmbeddedWalletState } from "./embedded-wallet-context";
const state = vi.hoisted(() => ({ user: null as null | { id: string }, mounts: 0 }));
vi.mock("@/hooks/use-session", () => ({ useSession: () => ({ ready: true, user: state.user }) }));
vi.mock("./privy-wallet-runtime", () => ({
  default: function MockRuntime({
    userId,
    publish,
  }: {
    userId: string | null;
    publish: Dispatch<SetStateAction<EmbeddedWalletState>>;
  }) {
    useEffect(() => {
      state.mounts++;
    }, []);
    useEffect(() => {
      publish({
        accountId: userId,
        ready: !!userId,
        address: userId ? `${userId}-wallet` : null,
        activate: async () => {},
        exportWallet: async () => {},
        prove: async () => {
          throw new Error("test");
        },
      });
    }, [userId, publish]);
    return null;
  },
}));
function Page() {
  const [text, setText] = useState("");
  const wallet = useEmbeddedWallet();
  return (
    <>
      <input aria-label="Research draft" value={text} onChange={(e) => setText(e.target.value)} />
      <p>{wallet.address || "no wallet"}</p>
    </>
  );
}
function App() {
  return (
    <EmbeddedWalletBoundary>
      <Page />
    </EmbeddedWalletBoundary>
  );
}
beforeEach(() => {
  vi.stubEnv("SSR", false);
  state.user = null;
  state.mounts = 0;
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});
describe("wallet loading isolation", () => {
  it("does not load the SDK for public visitors", () => {
    render(<App />);
    expect(state.mounts).toBe(0);
    expect(screen.getByText("no wallet")).toBeInTheDocument();
  });
  it("preserves an open draft when the SDK loads after login", async () => {
    const view = render(<App />);
    fireEvent.change(screen.getByLabelText("Research draft"), {
      target: { value: "Unfinished analysis" },
    });
    state.user = { id: "owner" };
    view.rerender(<App />);
    await screen.findByText("owner-wallet");
    expect(screen.getByLabelText("Research draft")).toHaveValue("Unfinished analysis");
    expect(state.mounts).toBe(1);
  });
  it("clears active addresses on logout and isolates the next account without reloading the SDK", async () => {
    state.user = { id: "owner" };
    const view = render(<App />);
    await screen.findByText("owner-wallet");
    state.user = null;
    view.rerender(<App />);
    expect(screen.getByText("no wallet")).toBeInTheDocument();
    state.user = { id: "next" };
    view.rerender(<App />);
    await waitFor(() => expect(screen.getByText("next-wallet")).toBeInTheDocument());
    expect(screen.queryByText("owner-wallet")).not.toBeInTheDocument();
    expect(state.mounts).toBe(1);
  });
});
