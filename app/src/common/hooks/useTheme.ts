import { useEffect } from "react";
import { create } from "zustand";

export type ThemePreference = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";

const THEME_KEY = "fanvault.theme";

function getSystemTheme(): ResolvedTheme {
  if (typeof window === "undefined" || !window.matchMedia) return "light";
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function getInitialPreference(): ThemePreference {
  if (typeof window === "undefined") return "system";
  try {
    const saved = window.localStorage.getItem(THEME_KEY);
    if (saved === "light" || saved === "dark" || saved === "system") {
      return saved;
    }
  } catch {
    // Fallback to system theme when storage is unavailable
  }
  return "system";
}

function resolveTheme(pref: ThemePreference): ResolvedTheme {
  return pref === "system" ? getSystemTheme() : pref;
}

function applyThemeToDom(resolved: ResolvedTheme) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  if (resolved === "dark") {
    root.classList.add("dark");
  } else {
    root.classList.remove("dark");
  }
  const metaTheme = document.querySelector("meta[name=\"theme-color\"]");
  if (metaTheme) {
    metaTheme.setAttribute("content", resolved === "dark" ? "#0B0C0E" : "#F2F2F7");
  }
}

interface ThemeStore {
  preference: ThemePreference;
  theme: ResolvedTheme;
  setTheme: (pref: ThemePreference) => void;
  toggleTheme: () => void;
  syncWithSystem: () => void;
}

const initialPref = getInitialPreference();
const initialResolved = resolveTheme(initialPref);
applyThemeToDom(initialResolved);

export const useThemeStore = create<ThemeStore>((set, get) => ({
  preference: initialPref,
  theme: initialResolved,
  setTheme: (preference) => {
    if (typeof window !== "undefined") {
      try {
        window.localStorage.setItem(THEME_KEY, preference);
      } catch {
        // Ignore storage write errors
      }
    }
    const theme = resolveTheme(preference);
    applyThemeToDom(theme);
    set({ preference, theme });
  },
  toggleTheme: () => {
    const next: ThemePreference = get().theme === "light" ? "dark" : "light";
    get().setTheme(next);
  },
  syncWithSystem: () => {
    const pref = get().preference;
    const theme = resolveTheme(pref);
    applyThemeToDom(theme);
    set({ theme });
  },
}));

export function useThemeSync() {
  const theme = useThemeStore((s) => s.theme);
  const syncWithSystem = useThemeStore((s) => s.syncWithSystem);

  useEffect(() => {
    applyThemeToDom(theme);
  }, [theme]);

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const listener = () => syncWithSystem();
    mq.addEventListener("change", listener);
    return () => mq.removeEventListener("change", listener);
  }, [syncWithSystem]);
}
