import { useEffect } from "react";
import { create } from "zustand";

export type ThemeMode = "light" | "dark";

const THEME_KEY = "fanvault.theme";

function getInitialTheme(): ThemeMode {
  if (typeof window === "undefined") return "light";
  const saved = window.localStorage.getItem(THEME_KEY);
  return saved === "dark" ? "dark" : "light";
}

function applyThemeToDom(theme: ThemeMode) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  if (theme === "dark") {
    root.classList.add("dark");
  } else {
    root.classList.remove("dark");
  }
  const metaTheme = document.querySelector("meta[name=\"theme-color\"]");
  if (metaTheme) {
    metaTheme.setAttribute("content", theme === "dark" ? "#121110" : "#F7F5F0");
  }
}

interface ThemeStore {
  theme: ThemeMode;
  setTheme: (theme: ThemeMode) => void;
  toggleTheme: () => void;
}

export const useThemeStore = create<ThemeStore>((set, get) => ({
  theme: getInitialTheme(),
  setTheme: (theme) => {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(THEME_KEY, theme);
    }
    applyThemeToDom(theme);
    set({ theme });
  },
  toggleTheme: () => {
    const next: ThemeMode = get().theme === "light" ? "dark" : "light";
    get().setTheme(next);
  },
}));

export function useThemeSync() {
  const theme = useThemeStore((s) => s.theme);
  useEffect(() => {
    applyThemeToDom(theme);
  }, [theme]);
}
