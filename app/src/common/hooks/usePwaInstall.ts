import { useEffect } from "react";
import { create } from "zustand";

const DISMISS_STORAGE_KEY = "fanvault.pwaPromptDismissed";

export type PwaPlatform = "ios" | "android" | "other";

export interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
  prompt(): Promise<void>;
}

function detectIsTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

function detectPlatform(): PwaPlatform {
  if (typeof navigator === "undefined") return "other";
  const ua = navigator.userAgent || "";
  if (
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
  ) {
    return "ios";
  }
  if (/Android/i.test(ua)) {
    return "android";
  }
  return "other";
}

function detectStandalone(): boolean {
  if (typeof window === "undefined") return false;
  const mediaStandalone = window.matchMedia?.("(display-mode: standalone)").matches ?? false;
  const iosStandalone =
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return mediaStandalone || iosStandalone;
}

function readDismissed(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(DISMISS_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

interface PwaInstallState {
  isTauri: boolean;
  platform: PwaPlatform;
  isStandalone: boolean;
  isInstalled: boolean;
  dismissed: boolean;
  deferredPrompt: BeforeInstallPromptEvent | null;
  setDeferredPrompt: (event: BeforeInstallPromptEvent | null) => void;
  markInstalled: () => void;
  dismissPermanently: () => void;
  promptInstall: () => Promise<"accepted" | "dismissed" | "manual">;
}

export const usePwaInstallStore = create<PwaInstallState>((set, get) => ({
  isTauri: detectIsTauri(),
  platform: detectPlatform(),
  isStandalone: detectStandalone(),
  isInstalled: detectStandalone(),
  dismissed: readDismissed(),
  deferredPrompt: null,

  setDeferredPrompt: (event) => set({ deferredPrompt: event }),

  markInstalled: () =>
    set({
      isInstalled: true,
      isStandalone: true,
      deferredPrompt: null,
    }),

  dismissPermanently: () => {
    try {
      window.localStorage.setItem(DISMISS_STORAGE_KEY, "1");
    } catch {
      // Ignore storage errors
    }
    set({ dismissed: true });
  },

  promptInstall: async () => {
    const promptEvent = get().deferredPrompt;
    if (!promptEvent) {
      return "manual";
    }
    try {
      await promptEvent.prompt();
      const choice = await promptEvent.userChoice;
      if (choice.outcome === "accepted") {
        set({ isInstalled: true, deferredPrompt: null });
        return "accepted";
      }
      set({ deferredPrompt: null });
      return "dismissed";
    } catch {
      set({ deferredPrompt: null });
      return "manual";
    }
  },
}));

let listenersBound = false;

export function usePwaInstallSync(): void {
  useEffect(() => {
    if (typeof window === "undefined" || detectIsTauri() || listenersBound) {
      return;
    }
    listenersBound = true;

    const onBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      usePwaInstallStore.getState().setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const onAppInstalled = () => {
      usePwaInstallStore.getState().markInstalled();
    };

    window.addEventListener("beforeinstallprompt", onBeforeInstallPrompt);
    window.addEventListener("appinstalled", onAppInstalled);

    return () => {
      listenersBound = false;
      window.removeEventListener("beforeinstallprompt", onBeforeInstallPrompt);
      window.removeEventListener("appinstalled", onAppInstalled);
    };
  }, []);
}
