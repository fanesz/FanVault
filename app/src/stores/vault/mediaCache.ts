import { useEffect, useState } from "react";
import { apiClient } from "@stores/shared";

export type MediaTier = "thumb" | "preview";

interface Tier1Entry {
  objectUrl: string;
  img?: HTMLImageElement;
  isFinal: boolean;
  bytes: number;
}

interface MediaIdbRecord {
  key: string;
  fileId: string;
  tier: MediaTier;
  blob: Blob;
  bytes: number;
  lastAccess: number;
}

const TIER1_LIMITS: Record<MediaTier, number> = {
  thumb: 300,
  preview: 48,
};

const IDB_NAME = "fanvault-media-cache-v1";
const IDB_VERSION = 1;
const IDB_STORE = "media";
const IDB_MAX_COUNT = 500;
const IDB_MAX_BYTES = 150 * 1024 * 1024; // 150 MB

const tier1Maps: Record<MediaTier, Map<string, Tier1Entry>> = {
  thumb: new Map(),
  preview: new Map(),
};

const inflight = new Map<string, Promise<string | null>>();
let idbPromise: Promise<IDBDatabase | null> | null = null;
let pruneTimer: number | null = null;

function isObjectUrlReferenced(url: string): boolean {
  for (const tier of ["thumb", "preview"] as const) {
    for (const entry of tier1Maps[tier].values()) {
      if (entry.objectUrl === url) return true;
    }
  }
  return false;
}

function revokeIfUnused(url: string, delayMs = 0) {
  const exec = () => {
    if (!isObjectUrlReferenced(url)) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Ignore already-revoked object URLs
      }
    }
  };
  if (delayMs > 0) {
    window.setTimeout(exec, delayMs);
  } else {
    exec();
  }
}

function setTier1(fileId: string, tier: MediaTier, next: Tier1Entry) {
  const map = tier1Maps[tier];
  const existing = map.get(fileId);
  if (existing) {
    map.delete(fileId);
  }
  map.set(fileId, next);

  if (existing && existing.objectUrl !== next.objectUrl) {
    // Allow active <img> elements a moment to swap src cleanly before revoking
    revokeIfUnused(existing.objectUrl, 2500);
  }

  const cap = TIER1_LIMITS[tier];
  while (map.size > cap) {
    const oldestKey = map.keys().next().value;
    if (!oldestKey) break;
    const evicted = map.get(oldestKey);
    map.delete(oldestKey);
    if (evicted) {
      revokeIfUnused(evicted.objectUrl);
    }
  }
}

async function preDecodeImage(objectUrl: string): Promise<HTMLImageElement | undefined> {
  if (typeof Image === "undefined") return undefined;
  const img = new Image();
  img.decoding = "async";
  img.src = objectUrl;
  try {
    await img.decode();
    return img;
  } catch {
    return undefined;
  }
}

function openIdb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") {
    return Promise.resolve(null);
  }
  if (idbPromise) return idbPromise;

  idbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          const store = db.createObjectStore(IDB_STORE, { keyPath: "key" });
          store.createIndex("lastAccess", "lastAccess", { unique: false });
          store.createIndex("fileId", "fileId", { unique: false });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          idbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });

  return idbPromise;
}

async function idbGet(key: string): Promise<MediaIdbRecord | null> {
  const db = await openIdb();
  if (!db) return null;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, "readonly");
      const req = tx.objectStore(IDB_STORE).get(key);
      req.onsuccess = () => resolve((req.result as MediaIdbRecord | undefined) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbTouch(record: MediaIdbRecord): Promise<void> {
  const db = await openIdb();
  if (!db) return;
  try {
    const tx = db.transaction(IDB_STORE, "readwrite");
    tx.objectStore(IDB_STORE).put({ ...record, lastAccess: Date.now() });
  } catch {
    // Non-fatal
  }
}

async function pruneIndexedDb(): Promise<void> {
  const db = await openIdb();
  if (!db) return;

  try {
    const records = await new Promise<MediaIdbRecord[]>((resolve) => {
      const tx = db.transaction(IDB_STORE, "readonly");
      const req = tx.objectStore(IDB_STORE).getAll();
      req.onsuccess = () => resolve((req.result as MediaIdbRecord[] | undefined) ?? []);
      req.onerror = () => resolve([]);
    });

    if (records.length === 0) return;

    let totalBytes = records.reduce((sum, r) => sum + (r.bytes || r.blob.size || 0), 0);
    if (records.length <= IDB_MAX_COUNT && totalBytes <= IDB_MAX_BYTES) return;

    records.sort((a, b) => a.lastAccess - b.lastAccess);
    const toDelete: string[] = [];
    let remainingCount = records.length;

    for (const rec of records) {
      if (remainingCount <= IDB_MAX_COUNT && totalBytes <= IDB_MAX_BYTES) break;
      toDelete.push(rec.key);
      remainingCount -= 1;
      totalBytes -= rec.bytes || rec.blob.size || 0;
    }

    if (toDelete.length > 0) {
      const tx = db.transaction(IDB_STORE, "readwrite");
      const store = tx.objectStore(IDB_STORE);
      for (const key of toDelete) {
        store.delete(key);
      }
    }
  } catch {
    // Non-fatal
  }
}

function schedulePrune() {
  if (pruneTimer !== null) return;
  pruneTimer = window.setTimeout(() => {
    pruneTimer = null;
    void pruneIndexedDb();
  }, 1500);
}

async function idbPut(fileId: string, tier: MediaTier, blob: Blob): Promise<void> {
  const db = await openIdb();
  if (!db) return;

  const record: MediaIdbRecord = {
    key: `${fileId}:${tier}`,
    fileId,
    tier,
    blob,
    bytes: blob.size,
    lastAccess: Date.now(),
  };

  try {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    });
    schedulePrune();
  } catch {
    // Non-fatal
  }
}

function readHeaderValue(
  headers: Record<string, unknown> & { get?: (name: string) => unknown },
  name: string
): string {
  if (typeof headers.get === "function") {
    const v = headers.get(name);
    if (v !== null && v !== undefined) return String(v).toLowerCase();
  }
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower && v !== undefined && v !== null) {
      return String(v).toLowerCase();
    }
  }
  return "";
}

/**
 * Synchronously reads a warm Tier-1 Object URL (and refreshes its LRU position).
 */
export function peekMediaUrl(fileId: string, tier: MediaTier): string | null {
  const map = tier1Maps[tier];
  const entry = map.get(fileId);
  if (!entry) return null;
  map.delete(fileId);
  map.set(fileId, entry);
  return entry.objectUrl;
}

export function isMediaFinal(fileId: string, tier: MediaTier): boolean {
  return Boolean(tier1Maps[tier].get(fileId)?.isFinal);
}

/**
 * Resolves a media variant via Tier-1 RAM LRU -> Tier-2 IndexedDB -> authenticated fetch.
 */
export async function getMediaUrl(
  fileId: string,
  tier: MediaTier,
  options?: { forceUpgrade?: boolean }
): Promise<string | null> {
  const forceUpgrade = Boolean(options?.forceUpgrade);
  if (!forceUpgrade) {
    const warm = peekMediaUrl(fileId, tier);
    if (warm) return warm;
  }

  const inflightKey = forceUpgrade ? `${fileId}:${tier}:upgrade` : `${fileId}:${tier}`;
  const pending = inflight.get(inflightKey);
  if (pending) return pending;

  const task = (async (): Promise<string | null> => {
    try {
      if (!forceUpgrade) {
        const rec = await idbGet(`${fileId}:${tier}`);
        if (rec?.blob) {
          const objectUrl = URL.createObjectURL(rec.blob);
          const img = tier === "preview" ? await preDecodeImage(objectUrl) : undefined;
          setTier1(fileId, tier, {
            objectUrl,
            img,
            isFinal: true,
            bytes: rec.bytes || rec.blob.size,
          });
          void idbTouch(rec);
          return objectUrl;
        }
      }

      const res = await apiClient.get<Blob>(`/v1/files/${fileId}/${tier}`, {
        responseType: "blob",
      });
      const blob = res.data;
      if (!(blob instanceof Blob) || blob.size === 0) {
        return null;
      }

      const headersObj = (res.headers ?? {}) as Record<string, unknown> & {
        get?: (name: string) => unknown;
      };
      const variantHeader = readHeaderValue(headersObj, "x-fanvault-variant");
      const cacheControl = readHeaderValue(headersObj, "cache-control");
      const isFinal =
        variantHeader === "ready" || cacheControl.includes("immutable");

      const objectUrl = URL.createObjectURL(blob);
      const img = tier === "preview" ? await preDecodeImage(objectUrl) : undefined;

      // Skip swapping if Tier-1 was already promoted to final concurrently
      const current = tier1Maps[tier].get(fileId);
      if (current?.isFinal && !isFinal) {
        revokeIfUnused(objectUrl);
        return current.objectUrl;
      }

      setTier1(fileId, tier, {
        objectUrl,
        img,
        isFinal,
        bytes: blob.size,
      });

      if (isFinal) {
        void idbPut(fileId, tier, blob);
      }

      return objectUrl;
    } catch {
      return null;
    } finally {
      inflight.delete(inflightKey);
    }
  })();

  inflight.set(inflightKey, task);
  return task;
}

export function prefetchMedia(fileId: string, tier: MediaTier): void {
  if (peekMediaUrl(fileId, tier)) return;
  void getMediaUrl(fileId, tier);
}

/**
 * Seeds Tier-1 cache immediately from a just-uploaded local File so both grid
 * thumbnails and Lightbox previews render in 0ms before server WebP finishes.
 */
export function seedFromUploadedFile(fileId: string, file: File): void {
  if (!file.type.startsWith("image/")) return;

  const fullUrl = URL.createObjectURL(file);
  setTier1(fileId, "preview", {
    objectUrl: fullUrl,
    isFinal: false,
    bytes: file.size,
  });
  setTier1(fileId, "thumb", {
    objectUrl: fullUrl,
    isFinal: false,
    bytes: file.size,
  });

  void preDecodeImage(fullUrl).then((decoded) => {
    const prevEntry = tier1Maps.preview.get(fileId);
    if (prevEntry && prevEntry.objectUrl === fullUrl && decoded) {
      prevEntry.img = decoded;
    }
  });

  // Asynchronously create a compact <=400px thumbnail blob for the grid
  void (async () => {
    if (typeof createImageBitmap !== "function" || typeof document === "undefined") return;
    let bitmap: ImageBitmap | null = null;
    try {
      bitmap = await createImageBitmap(file);
      const maxEdge = 400;
      const w = bitmap.width;
      const h = bitmap.height;
      if (w <= 0 || h <= 0) return;

      const scale = Math.min(1, maxEdge / Math.max(w, h));
      const dstW = Math.max(1, Math.round(w * scale));
      const dstH = Math.max(1, Math.round(h * scale));

      const canvas = document.createElement("canvas");
      canvas.width = dstW;
      canvas.height = dstH;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.drawImage(bitmap, 0, 0, dstW, dstH);

      const thumbBlob = await new Promise<Blob | null>((resolve) => {
        canvas.toBlob(
          (b) => {
            if (b) {
              resolve(b);
            } else {
              canvas.toBlob((jb) => resolve(jb), "image/jpeg", 0.8);
            }
          },
          "image/webp",
          0.78
        );
      });
      if (!thumbBlob) return;

      // Do not overwrite if server's final thumbnail already arrived
      const curThumb = tier1Maps.thumb.get(fileId);
      if (curThumb?.isFinal) return;

      const thumbUrl = URL.createObjectURL(thumbBlob);
      setTier1(fileId, "thumb", {
        objectUrl: thumbUrl,
        isFinal: false,
        bytes: thumbBlob.size,
      });
    } catch {
      // Unsupported browser image decode (e.g. HEIC); keep fullUrl seed until server finishes
    } finally {
      bitmap?.close();
    }
  })();
}

export function evictMedia(fileIds: string[]): void {
  if (fileIds.length === 0) return;
  for (const fileId of fileIds) {
    for (const tier of ["thumb", "preview"] as const) {
      const entry = tier1Maps[tier].get(fileId);
      if (entry) {
        tier1Maps[tier].delete(fileId);
        revokeIfUnused(entry.objectUrl);
      }
    }
  }

  void openIdb().then((db) => {
    if (!db) return;
    try {
      const tx = db.transaction(IDB_STORE, "readwrite");
      const store = tx.objectStore(IDB_STORE);
      for (const fileId of fileIds) {
        store.delete(`${fileId}:thumb`);
        store.delete(`${fileId}:preview`);
      }
    } catch {
      // Non-fatal
    }
  });
}

export async function getMediaCacheStats(): Promise<{ count: number; totalBytes: number }> {
  const db = await openIdb();
  if (!db) {
    let memCount = 0;
    let memBytes = 0;
    for (const tier of ["thumb", "preview"] as const) {
      for (const entry of tier1Maps[tier].values()) {
        memCount += 1;
        memBytes += entry.bytes;
      }
    }
    return { count: memCount, totalBytes: memBytes };
  }

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, "readonly");
      const req = tx.objectStore(IDB_STORE).getAll();
      req.onsuccess = () => {
        const records = (req.result as MediaIdbRecord[] | undefined) ?? [];
        const totalBytes = records.reduce((sum, r) => sum + (r.bytes || r.blob.size || 0), 0);
        resolve({ count: records.length, totalBytes });
      };
      req.onerror = () => resolve({ count: 0, totalBytes: 0 });
    } catch {
      resolve({ count: 0, totalBytes: 0 });
    }
  });
}

export async function clearMediaCache(): Promise<void> {
  inflight.clear();
  for (const tier of ["thumb", "preview"] as const) {
    for (const entry of tier1Maps[tier].values()) {
      try {
        URL.revokeObjectURL(entry.objectUrl);
      } catch {
        // Ignore
      }
    }
    tier1Maps[tier].clear();
  }

  const db = await openIdb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export type CachedMediaStatus = "idle" | "loading" | "ready" | "pending" | "error";

export function useCachedMedia(
  fileId: string | null,
  tier: MediaTier,
  thumbStatus?: string
): { url: string | null; status: CachedMediaStatus; isSyncHit: boolean } {
  const shouldSkip = !fileId || (tier === "thumb" && thumbStatus === "none");
  const syncHit = shouldSkip ? null : peekMediaUrl(fileId, tier);

  const [state, setState] = useState<{
    fileId: string | null;
    tier: MediaTier;
    url: string | null;
    status: CachedMediaStatus;
  }>(() => ({
    fileId,
    tier,
    url: syncHit,
    status: shouldSkip
      ? "idle"
      : syncHit
        ? "ready"
        : thumbStatus === "pending"
          ? "pending"
          : "loading",
  }));

  useEffect(() => {
    if (!fileId || (tier === "thumb" && thumbStatus === "none")) {
      setState({ fileId, tier, url: null, status: "idle" });
      return;
    }

    let cancelled = false;
    const warmUrl = peekMediaUrl(fileId, tier);
    const alreadyFinal = isMediaFinal(fileId, tier);

    if (warmUrl) {
      setState({ fileId, tier, url: warmUrl, status: "ready" });

      if (thumbStatus === "ready" && !alreadyFinal) {
        void getMediaUrl(fileId, tier, { forceUpgrade: true }).then((upgraded) => {
          if (!cancelled && upgraded) {
            setState({ fileId, tier, url: upgraded, status: "ready" });
          }
        });
      }
      return () => {
        cancelled = true;
      };
    }

    setState({
      fileId,
      tier,
      url: null,
      status: thumbStatus === "pending" ? "pending" : "loading",
    });

    void getMediaUrl(fileId, tier).then((resolved) => {
      if (cancelled) return;
      if (resolved) {
        setState({ fileId, tier, url: resolved, status: "ready" });
      } else {
        setState({
          fileId,
          tier,
          url: null,
          status: thumbStatus === "pending" ? "pending" : "error",
        });
      }
    });

    return () => {
      cancelled = true;
    };
  }, [fileId, tier, thumbStatus]);

  if (state.fileId === fileId && state.tier === tier) {
    return {
      url: state.url,
      status: state.status,
      isSyncHit: Boolean(syncHit && state.url === syncHit),
    };
  }

  return {
    url: syncHit,
    status: shouldSkip ? "idle" : syncHit ? "ready" : thumbStatus === "pending" ? "pending" : "loading",
    isSyncHit: Boolean(syncHit),
  };
}
