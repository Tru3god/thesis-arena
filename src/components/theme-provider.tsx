import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { Moon, Sun } from "lucide-react";

export type ThemePreference = "light" | "dark" | "system";
const key = "thesis-theme";
const ThemeContext = createContext({
  preference: "system" as ThemePreference,
  resolved: "light" as "light" | "dark",
  setPreference: (_value: ThemePreference) => {},
});

// Runs before first paint; storage-disabled browsers still follow the device theme.
export const themeBootstrap = `(()=>{let p='system';try{p=localStorage.getItem('${key}')||p}catch{}let d=p==='dark'||(p!=='light'&&window.matchMedia?.('(prefers-color-scheme: dark)').matches);document.documentElement.classList.toggle('dark',!!d);document.documentElement.style.colorScheme=d?'dark':'light'})()`;

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [preference, setPreference] = useState<ThemePreference>("system");
  const [resolved, setResolved] = useState<"light" | "dark">("light");
  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    let current: ThemePreference = "system";
    const apply = (value: ThemePreference) => {
      current = value;
      const next = value === "system" ? (media.matches ? "dark" : "light") : value;
      setPreference(value);
      setResolved(next);
      document.documentElement.classList.toggle("dark", next === "dark");
      document.documentElement.style.colorScheme = next;
    };
    const read = () => {
      let value: string | null = null;
      try {
        value = localStorage.getItem(key);
      } catch {
        /* Device preference remains available. */
      }
      apply(value === "light" || value === "dark" ? value : "system");
    };
    read();
    const change = (event: Event) => {
      if (event instanceof CustomEvent) apply(event.detail as ThemePreference);
    };
    const storage = (event: StorageEvent) => {
      if (event.key === key || event.key === null) read();
    };
    const deviceChange = () => apply(current);
    media.addEventListener("change", deviceChange);
    window.addEventListener("storage", storage);
    window.addEventListener("thesis-theme-change", change);
    return () => {
      media.removeEventListener("change", deviceChange);
      window.removeEventListener("storage", storage);
      window.removeEventListener("thesis-theme-change", change);
    };
  }, []);
  const choose = (value: ThemePreference) => {
    try {
      localStorage.setItem(key, value);
    } catch {
      /* Apply for this tab even without storage. */
    }
    window.dispatchEvent(new CustomEvent("thesis-theme-change", { detail: value }));
  };
  return (
    <ThemeContext.Provider value={{ preference, resolved, setPreference: choose }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  return useContext(ThemeContext);
}

export function ThemeControl() {
  const { preference, resolved, setPreference } = useTheme();
  return (
    <label className="theme-control">
      {resolved === "dark" ? (
        <Moon size={17} aria-hidden="true" />
      ) : (
        <Sun size={17} aria-hidden="true" />
      )}
      <span className="sr-only">Colour mode</span>
      <select
        aria-label="Colour mode"
        value={preference}
        onChange={(event) => setPreference(event.target.value as ThemePreference)}
      >
        <option value="system">System</option>
        <option value="light">Light</option>
        <option value="dark">Dark</option>
      </select>
    </label>
  );
}
