import { cleanup, fireEvent, render, screen, act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ThemeControl, ThemeProvider, themeBootstrap } from "@/components/theme-provider";

let dark = false;
let deviceChange: () => void;
beforeEach(() => {
  localStorage.clear();
  document.documentElement.classList.remove("dark", "theme-explorer");
  dark = false;
  vi.spyOn(window, "matchMedia").mockImplementation(
    () =>
      ({
        get matches() {
          return dark;
        },
        addEventListener: (_: string, handler: () => void) => {
          deviceChange = handler;
        },
        removeEventListener: vi.fn(),
      }) as unknown as MediaQueryList,
  );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const mount = () =>
  render(
    <ThemeProvider>
      <ThemeControl />
    </ThemeProvider>,
  );
describe("colour preference", () => {
  it("persists an explicit choice and restores it across remounts", () => {
    const view = mount();
    fireEvent.change(screen.getByLabelText("Colour mode"), { target: { value: "dark" } });
    expect(document.documentElement).toHaveClass("dark");
    expect(localStorage.getItem("thesis-theme")).toBe("dark");
    view.unmount();
    mount();
    expect(screen.getByLabelText("Colour mode")).toHaveValue("dark");
    fireEvent.change(screen.getByLabelText("Colour mode"), { target: { value: "light" } });
    expect(document.documentElement).not.toHaveClass("dark");
  });
  it("persists Explorer through reload, device changes and tab synchronization", () => {
    const view = mount();
    fireEvent.change(screen.getByLabelText("Colour mode"), { target: { value: "explorer" } });
    expect(document.documentElement).toHaveClass("dark", "theme-explorer");
    expect(localStorage.getItem("thesis-theme")).toBe("explorer");
    dark = false;
    act(() => deviceChange());
    expect(document.documentElement).toHaveClass("theme-explorer");
    view.unmount();
    mount();
    expect(screen.getByLabelText("Colour mode")).toHaveValue("explorer");
    document.documentElement.classList.remove("dark", "theme-explorer");
    window.eval(themeBootstrap);
    expect(document.documentElement).toHaveClass("dark", "theme-explorer");
    localStorage.setItem("thesis-theme", "light");
    act(() => window.dispatchEvent(new StorageEvent("storage", { key: "thesis-theme" })));
    expect(document.documentElement).not.toHaveClass("theme-explorer");
    expect(document.documentElement).not.toHaveClass("dark");
  });
  it("tracks device changes only when System is selected", () => {
    mount();
    dark = true;
    act(() => deviceChange());
    expect(document.documentElement).toHaveClass("dark");
    fireEvent.change(screen.getByLabelText("Colour mode"), { target: { value: "light" } });
    act(() => deviceChange());
    expect(document.documentElement).not.toHaveClass("dark");
    fireEvent.change(screen.getByLabelText("Colour mode"), { target: { value: "system" } });
    expect(document.documentElement).toHaveClass("dark");
  });
  it("synchronizes a choice from another tab", () => {
    mount();
    localStorage.setItem("thesis-theme", "dark");
    act(() => window.dispatchEvent(new StorageEvent("storage", { key: "thesis-theme" })));
    expect(screen.getByLabelText("Colour mode")).toHaveValue("dark");
  });
  it("still applies choices when storage is unavailable", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("Blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("Blocked");
    });
    mount();
    fireEvent.change(screen.getByLabelText("Colour mode"), { target: { value: "dark" } });
    act(() => deviceChange());
    expect(document.documentElement).toHaveClass("dark");
  });
  it("sets the saved theme before hydration, including invalid preference fallback", () => {
    localStorage.setItem("thesis-theme", "dark");
    window.eval(themeBootstrap);
    expect(document.documentElement).toHaveClass("dark");
    localStorage.setItem("thesis-theme", "invalid");
    window.eval(themeBootstrap);
    expect(document.documentElement).not.toHaveClass("dark");
  });
});
