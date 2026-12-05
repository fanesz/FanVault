import { create } from "zustand";

const PWA_SHARE_CACHE_NAME = "fanvault-share-inbox";

export interface PendingShareFile {
  id: string;
  file: File;
  previewUrl: string | null;
}

interface ShareQueueState {
  items: PendingShareFile[];
  source: "tauri" | "pwa" | null;
  setShareItems: (items: PendingShareFile[], source: "tauri" | "pwa") => void;
  removeShareItem: (id: string) => void;
  clearShareItems: () => void;
}

const consumedNativeIds = new Set<string>();
let consumeLock: Promise<number> | null = null;

function buildPreviewUrl(file: File): string | null {
  if (file.type.startsWith("image/") && typeof URL !== "undefined") {
    return URL.createObjectURL(file);
  }
  return null;
}

export const useShareQueueStore = create<ShareQueueState>((set) => ({
  items: [],
  source: null,
  setShareItems: (nextItems, source) =>
    set((state) => {
      const existingKeys = new Set(state.items.map((it) => it.id));
      const merged = [...state.items];
      for (const item of nextItems) {
        if (!existingKeys.has(item.id)) {
          merged.push(item);
        } else if (item.previewUrl) {
          URL.revokeObjectURL(item.previewUrl);
        }
      }
      return { items: merged, source: merged.length > 0 ? source : null };
    }),
  removeShareItem: (id) =>
    set((state) => {
      const target = state.items.find((it) => it.id === id);
      if (target?.previewUrl) {
        URL.revokeObjectURL(target.previewUrl);
      }
      const next = state.items.filter((it) => it.id !== id);
      return { items: next, source: next.length > 0 ? state.source : null };
    }),
  clearShareItems: () =>
    set((state) => {
      for (const item of state.items) {
        if (item.previewUrl) {
          URL.revokeObjectURL(item.previewUrl);
        }
      }
      consumedNativeIds.clear();
      return { items: [], source: null };
    }),
}));

async function consumeFromTauri(): Promise<number> {
  if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) {
    return 0;
  }

  try {
    const sharehub = await import("@sosweetham/tauri-plugin-sharehub-api");
    const { items } = await sharehub.getPendingShares();
    if (!items || items.length === 0) return 0;

    const freshFiles: PendingShareFile[] = [];
    for (const item of items) {
      if (consumedNativeIds.has(item.id)) continue;
      if (item.kind !== "image" && item.kind !== "file") continue;

      const buffer = await sharehub.readSharedItem(item.id);
      const mimeType = item.mimeType || "application/octet-stream";
      const ext = mimeType.includes("/") ? mimeType.split("/")[1]?.split(";")[0] : "bin";
      const fallbackName = `foto-${Date.now()}.${ext || "jpg"}`;
      const file = new File([buffer], item.name || fallbackName, { type: mimeType });

      consumedNativeIds.add(item.id);
      freshFiles.push({
        id: `native:${item.id}`,
        file,
        previewUrl: buildPreviewUrl(file),
      });
    }

    if (freshFiles.length > 0) {
      useShareQueueStore.getState().setShareItems(freshFiles, "tauri");
    }
    return freshFiles.length;
  } catch {
    return 0;
  }
}

async function consumeFromPwaCache(): Promise<number> {
  if (typeof window === "undefined" || !("caches" in window)) {
    return 0;
  }

  try {
    const cache = await window.caches.open(PWA_SHARE_CACHE_NAME);
    const keys = await cache.keys();
    if (keys.length === 0) return 0;

    const freshFiles: PendingShareFile[] = [];
    for (const req of keys) {
      const res = await cache.match(req);
      if (!res) continue;
      const blob = await res.blob();
      const rawName = res.headers.get("X-Share-Filename");
      const filename = rawName ? decodeURIComponent(rawName) : `foto-${Date.now()}.jpg`;
      const file = new File([blob], filename, {
        type: blob.type || "application/octet-stream",
      });
      freshFiles.push({
        id: `pwa:${req.url}`,
        file,
        previewUrl: buildPreviewUrl(file),
      });
      await cache.delete(req);
    }

    if (freshFiles.length > 0) {
      useShareQueueStore.getState().setShareItems(freshFiles, "pwa");
    }
    return freshFiles.length;
  } catch {
    return 0;
  }
}

/**
 * Checks both native Tauri sharehub queue (Android / iOS) and PWA Share Target cache
 * and enqueues any newly shared photos/videos/files into the confirmation screen store.
 */
export async function consumeMobileShares(): Promise<number> {
  if (consumeLock) return consumeLock;

  consumeLock = (async () => {
    const nativeCount = await consumeFromTauri();
    const pwaCount = await consumeFromPwaCache();
    return nativeCount + pwaCount;
  })().finally(() => {
    consumeLock = null;
  });

  return consumeLock;
}

/**
 * Clears native/PWA temporary share storage after user confirms upload or cancels.
 */
export async function finalizeNativeShareCleanup(): Promise<void> {
  useShareQueueStore.getState().clearShareItems();

  if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
    try {
      const sharehub = await import("@sosweetham/tauri-plugin-sharehub-api");
      await sharehub.clearPendingShares();
    } catch {
      // Ignore cleanup errors on desktop no-op or missing queue
    }
  }

  if (typeof window !== "undefined" && "caches" in window) {
    try {
      await window.caches.delete(PWA_SHARE_CACHE_NAME);
    } catch {
      // Ignore cache delete failure
    }
  }
}
