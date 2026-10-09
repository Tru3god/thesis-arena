import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { WalletConnectionState } from "./connection-state";
vi.mock("@tanstack/react-router", () => ({ Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a> }));
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
it("offers retry after a slow connection without retrying automatically", () => {
  vi.useFakeTimers();
  const retry = vi.fn();
  render(<WalletConnectionState status="connecting" retry={retry} />);
  act(() => vi.advanceTimersByTime(20000));
  expect(retry).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Retry wallet connection" }));
  expect(retry).toHaveBeenCalledTimes(1);
});
it("does not restart an in-flight wallet creation when it takes longer", () => {
  vi.useFakeTimers();
  const retry = vi.fn();
  render(<WalletConnectionState status="creating" retry={retry} />);
  act(() => vi.advanceTimersByTime(20000));
  expect(screen.queryByRole("button", { name: "Retry wallet connection" })).not.toBeInTheDocument();
  expect(retry).not.toHaveBeenCalled();
});
it("disables connection retry offline and restores it when connectivity returns", () => {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  const retry = vi.fn();
  render(<WalletConnectionState status="failed" retry={retry} />);
  expect(screen.queryByRole("button", { name: "Retry wallet connection" })).not.toBeInTheDocument();
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  fireEvent(window, new Event("online"));
  fireEvent.click(screen.getByRole("button", { name: "Retry wallet connection" }));
  expect(retry).toHaveBeenCalledTimes(1);
});