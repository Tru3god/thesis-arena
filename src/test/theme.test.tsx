import { cleanup, fireEvent, render, screen, act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ThemeControl, ThemeProvider, themeBootstrap } from "@/components/theme-provider";

let dark = false;
let deviceChange: () => void;
beforeEach(() => {
  localStorage.clear();
  document.documentElement.classList.remove("dark", "theme-explorer");
  dark = false;
  document.documentElement.style.colorScheme = "";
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
  it.each([false, true])(
    "defaults to Explorer before and after hydration with device dark=%s",
    (deviceDark) => {
      dark = deviceDark;
      window.eval(themeBootstrap);
      expect(document.documentElement).toHaveClass("dark", "theme-explorer");
      expect(document.documentElement.style.colorScheme).toBe("dark");
      mount();
      expect(screen.getByLabelText("Colour mode")).toHaveValue("explorer");
      expect(localStorage.getItem("thesis-theme")).toBeNull();
      dark = !dark;
      act(() => deviceChange());
      expect(document.documentElement).toHaveClass("dark", "theme-explorer");
    },
  );
  it.each(["light", "dark", "system", "explorer"])(
    "keeps a saved %s choice during bootstrap and hydration",
    (preference) => {
      localStorage.setItem("thesis-theme", preference);
      dark = false;
      window.eval(themeBootstrap);
      const expectedDark = preference === "dark" || preference === "explorer";
      expect(document.documentElement.classList.contains("dark")).toBe(expectedDark);
      expect(document.documentElement.classList.contains("theme-explorer")).toBe(
        preference === "explorer",
      );
      mount();
      expect(screen.getByLabelText("Colour mode")).toHaveValue(preference);
      expect(document.documentElement.classList.contains("dark")).toBe(expectedDark);
      expect(document.documentElement.classList.contains("theme-explorer")).toBe(
        preference === "explorer",
      );
      expect(localStorage.getItem("thesis-theme")).toBe(preference);
    },
  );
  it("returns to Explorer when a saved preference is removed in another tab", () => {
    localStorage.setItem("thesis-theme", "light");
    mount();
    localStorage.removeItem("thesis-theme");
    act(() => window.dispatchEvent(new StorageEvent("storage", { key: "thesis-theme" })));
    expect(screen.getByLabelText("Colour mode")).toHaveValue("explorer");
    expect(document.documentElement).toHaveClass("dark", "theme-explorer");
  });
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
    localStorage.setItem("thesis-theme", "system");
    mount();
    expect(document.documentElement).not.toHaveClass("dark", "theme-explorer");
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
    window.eval(themeBootstrap);
    expect(document.documentElement).toHaveClass("dark", "theme-explorer");
    mount();
    expect(screen.getByLabelText("Colour mode")).toHaveValue("explorer");
    expect(document.documentElement.style.colorScheme).toBe("dark");
    fireEvent.change(screen.getByLabelText("Colour mode"), { target: { value: "light" } });
    act(() => deviceChange());
    expect(document.documentElement).not.toHaveClass("dark", "theme-explorer");
    fireEvent.change(screen.getByLabelText("Colour mode"), { target: { value: "dark" } });
    expect(document.documentElement).toHaveClass("dark");
  });
  it("sets the saved theme before hydration, including invalid preference fallback", () => {
    localStorage.setItem("thesis-theme", "dark");
    window.eval(themeBootstrap);
    expect(document.documentElement).toHaveClass("dark");
    localStorage.setItem("thesis-theme", "invalid");
    window.eval(themeBootstrap);
    expect(document.documentElement).toHaveClass("dark", "theme-explorer");
    mount();
    expect(screen.getByLabelText("Colour mode")).toHaveValue("explorer");
  });
});
