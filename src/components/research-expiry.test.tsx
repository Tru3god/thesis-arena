import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ResearchExpiry } from "./research-expiry";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-09T12:00:00Z"));
});
afterEach(() => vi.useRealTimers());

it("expires at the exact deadline without needing a reload", () => {
  render(<ResearchExpiry deadline="2026-12-09T12:00:01Z" />);
  act(() => vi.advanceTimersByTime(999));
  expect(screen.queryByText("Expired")).not.toBeInTheDocument();
  act(() => vi.advanceTimersByTime(1));
  expect(screen.getByText("Expired")).toBeInTheDocument();
});

it("catches up after a suspended tab and recalculates an edited draft deadline", () => {
  const view = render(<ResearchExpiry deadline="2026-12-09T13:00:00Z" />);
  vi.setSystemTime(new Date("2026-12-09T14:00:00Z"));
  act(() => window.dispatchEvent(new Event("focus")));
  expect(screen.getByText("Expired")).toBeInTheDocument();
  view.rerender(<ResearchExpiry deadline="2026-12-10T14:00:00Z" />);
  expect(screen.queryByText("Expired")).not.toBeInTheDocument();
});

it("supports deadlines beyond the browser timer limit without expiring early", () => {
  render(<ResearchExpiry deadline="2027-12-09T12:00:00Z" />);
  act(() => vi.advanceTimersByTime(2147483647));
  expect(screen.queryByText("Expired")).not.toBeInTheDocument();
});
