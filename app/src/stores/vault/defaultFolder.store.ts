import { create } from "zustand";
import type { ItemVisibility } from "./vault.types";

const STORAGE_KEY = "fanvault.defaultTarget";

export type DefaultVaultTarget =
  | {
    kind: "folder";
    folderId: string;
    folderName: string;
    visibility: ItemVisibility;
  }
  | {
    kind: "scope";
    scope: "public" | "private";
    label: string;
  };

function readInitialTarget(): DefaultVaultTarget | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<DefaultVaultTarget>;
    if (
      parsed.kind === "folder" &&
      typeof parsed.folderId === "string" &&
      parsed.folderId.length > 0 &&
      typeof parsed.folderName === "string"
    ) {
      return {
        kind: "folder",
        folderId: parsed.folderId,
        folderName: parsed.folderName,
        visibility: parsed.visibility === "public" ? "public" : "private",
      };
    }
    if (
      parsed.kind === "scope" &&
      (parsed.scope === "public" || parsed.scope === "private")
    ) {
      return {
        kind: "scope",
        scope: parsed.scope,
        label: parsed.scope === "public" ? "Ruang Publik" : "Ruang Pribadi",
      };
    }
  } catch {
    // Ignore malformed local storage
  }
  return null;
}

interface DefaultFolderState {
  target: DefaultVaultTarget | null;
  setDefaultTarget: (target: DefaultVaultTarget | null) => void;
  clearDefaultTarget: () => void;
}

export const useDefaultFolderStore = create<DefaultFolderState>((set) => ({
  target: readInitialTarget(),
  setDefaultTarget: (target) => {
    try {
      if (target) {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(target));
      } else {
        window.localStorage.removeItem(STORAGE_KEY);
      }
    } catch {
      // Ignore storage quota / privacy mode errors
    }
    set({ target });
  },
  clearDefaultTarget: () => {
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore
    }
    set({ target: null });
  },
}));

// Tracks whether opening `/` in the current app session has already redirected
// to the configured default folder, so clicking "Beranda" / "Semua" later stays at root.
let startupRedirectHandled = false;

export function hasHandledStartupRedirect(): boolean {
  return startupRedirectHandled;
}

export function markStartupRedirectHandled(): void {
  startupRedirectHandled = true;
}

export function resetStartupRedirect(): void {
  startupRedirectHandled = false;
}
