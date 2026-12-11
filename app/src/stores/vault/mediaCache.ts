import { useEffect, useState } from "react";
import { useNetworkStore } from "@stores/network/network.store";
import { apiClient, getAccessToken } from "@stores/shared";

export type MediaTier = "thumb_sm" | "thumb" | "preview" | "original";
export type MediaVariant = MediaTier;

const ALL_TIERS: readonly MediaTier[] = ["thumb_sm", "thumb", "preview", "original"];

const RENDERABLE_ORIGINAL_MIMES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/jfif",
  "image/pjpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/avif",
  "image/bmp",
  "image/svg+xml",
]);

const RENDERABLE_ORIGINAL_EXTS = new Set([
  ".jpg",
  ".jpeg",
  ".jfif",
  ".pjpeg",
  ".pjp",
  ".png",
  ".webp",
  ".gif",
  ".avif",
  ".bmp",
  ".svg",
]);

export function isBrowserRenderableOriginal(mimeType: string, filename?: string): boolean {
  const normalizedMime = (mimeType || "").split(";")[0].trim().toLowerCase();
  if (RENDERABLE_ORIGINAL_MIMES.has(normalizedMime)) {
    return true;
  }

  if (
    normalizedMime &&
    normalizedMime !== "application/octet-stream" &&
    normalizedMime !== "binary/octet-stream"
  ) {
    return false;
  }

  if (!filename) return false;
  const trimmed = filename.trim().toLowerCase();
  const dotIdx = trimmed.lastIndexOf(".");
  if (dotIdx < 0 || dotIdx === trimmed.length - 1) return false;
  return RENDERABLE_ORIGINAL_EXTS.has(trimmed.slice(dotIdx));
}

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
  blob?: Blob;
  buffer?: ArrayBuffer;
  mimeType?: string;
  bytes: number;
  lastAccess: number;
}

const TIER1_LIMITS: Record<MediaTier, number> = {
  thumb_sm: 1500, // 160px WebP ~3 KB each
  thumb: 1200, // 400-600px WebP ~15-25 KB each
  preview: 48,
  original: 12,
};

const IDB_NAME = "fanvault-media-cache-v1";
const IDB_VERSION = 1;
const IDB_STORE = "media";
export const IDB_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const IDB_MAX_COUNT = 500;
const IDB_MAX_BYTES = 250 * 1024 * 1024; // 250 MB
const IDB_MAX_ORIGINAL_ITEM_BYTES = 25 * 1024 * 1024; // 25 MB

const tier1Maps: Record<MediaTier, Map<string, Tier1Entry>> = {
  thumb_sm: new Map(),
  thumb: new Map(),
  preview: new Map(),
  original: new Map(),
};

/** Max simultaneous network fetches for media blobs (keeps home-server load bounded). */
export const MAX_CONCURRENT_FETCHES = 8;

type MediaRequestState = "idb" | "queued" | "active" | "done";

interface MediaRequest {
  key: string;
  subscribers: number;
  controller: AbortController;
  state: MediaRequestState;
  dequeue: (() => void) | null;
  promise: Promise<string | null>;
}

interface FetchWaiter {
  resolve: (granted: boolean) => void;
}

const inflight = new Map<string, MediaRequest>();
const highPriorityQueue: FetchWaiter[] = [];
const lowPriorityQueue: FetchWaiter[] = [];
let activeFetches = 0;

function pumpFetchQueue() {
  while (activeFetches < MAX_CONCURRENT_FETCHES) {
    // Preview/original (user is looking at it) first, FIFO.
    // Thumbnails LIFO: the most recently mounted tiles are the ones on screen.
    const next = highPriorityQueue.shift() ?? lowPriorityQueue.pop();
    if (!next) return;
    activeFetches += 1;
    next.resolve(true);
  }
}

function acquireFetchSlot(request: MediaRequest, tier: MediaTier): Promise<boolean> {
  if (activeFetches < MAX_CONCURRENT_FETCHES) {
    activeFetches += 1;
    return Promise.resolve(true);
  }
  const queue = tier === "preview" || tier === "original" ? highPriorityQueue : lowPriorityQueue;
  return new Promise<boolean>((resolve) => {
    const waiter: FetchWaiter = { resolve };
    queue.push(waiter);
    request.dequeue = () => {
      const idx = queue.indexOf(waiter);
      if (idx >= 0) queue.splice(idx, 1);
      request.dequeue = null;
      resolve(false);
    };
  });
}

function releaseFetchSlot() {
  activeFetches = Math.max(0, activeFetches - 1);
  pumpFetchQueue();
}

let idbPromise: Promise<IDBDatabase | null> | null = null;
let pruneTimer: ReturnType<typeof setTimeout> | null = null;
let startupPruneScheduled = false;

function isObjectUrlReferenced(url: string): boolean {
  for (const tier of ALL_TIERS) {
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
      revokeIfUnused(evicted.objectUrl, 5000);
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
        if (!startupPruneScheduled) {
          startupPruneScheduled = true;
          schedulePrune();
        }
      };
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });

  return idbPromise;
}

function isRecordExpired(record: MediaIdbRecord, now = Date.now()): boolean {
  return typeof record.lastAccess !== "number" || now - record.lastAccess > IDB_TTL_MS;
}

async function idbDeleteKeys(db: IDBDatabase, keys: Iterable<string>): Promise<void> {
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, "readwrite");
      const store = tx.objectStore(IDB_STORE);
      for (const key of keys) {
        store.delete(key);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function idbGet(key: string): Promise<MediaIdbRecord | null> {
  const db = await openIdb();
  if (!db) return null;

  const rec = await new Promise<MediaIdbRecord | null>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, "readonly");
      const req = tx.objectStore(IDB_STORE).get(key);
      req.onsuccess = () => resolve((req.result as MediaIdbRecord | undefined) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });

  if (!rec) return null;

  if (isRecordExpired(rec)) {
    await idbDeleteKeys(db, [key]);
    return null;
  }

  return rec;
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

export async function pruneExpiredMediaCache(): Promise<number> {
  const db = await openIdb();
  if (!db) return 0;

  try {
    const records = await new Promise<MediaIdbRecord[]>((resolve) => {
      const tx = db.transaction(IDB_STORE, "readonly");
      const req = tx.objectStore(IDB_STORE).getAll();
      req.onsuccess = () => resolve((req.result as MediaIdbRecord[] | undefined) ?? []);
      req.onerror = () => resolve([]);
    });

    if (records.length === 0) return 0;

    const now = Date.now();
    const expiredKeys: string[] = [];
    for (const rec of records) {
      if (isRecordExpired(rec, now)) {
        expiredKeys.push(rec.key);
      }
    }

    if (expiredKeys.length === 0) return 0;

    await idbDeleteKeys(db, expiredKeys);
    return expiredKeys.length;
  } catch {
    return 0;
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

    const now = Date.now();
    const toDelete = new Set<string>();
    const fresh: MediaIdbRecord[] = [];

    // 1. Delete ALL records older than 7 days regardless of count/bytes
    for (const rec of records) {
      if (isRecordExpired(rec, now)) {
        toDelete.add(rec.key);
      } else {
        fresh.push(rec);
      }
    }

    // 2. Apply LRU count and byte limits to remaining non-expired records
    let totalBytes = fresh.reduce(
      (sum, r) => sum + (r.bytes || r.buffer?.byteLength || r.blob?.size || 0),
      0
    );
    if (fresh.length > IDB_MAX_COUNT || totalBytes > IDB_MAX_BYTES) {
      fresh.sort((a, b) => a.lastAccess - b.lastAccess);
      let remainingCount = fresh.length;

      for (const rec of fresh) {
        if (remainingCount <= IDB_MAX_COUNT && totalBytes <= IDB_MAX_BYTES) break;
        toDelete.add(rec.key);
        remainingCount -= 1;
        totalBytes -= rec.bytes || rec.buffer?.byteLength || rec.blob?.size || 0;
      }
    }

    if (toDelete.size > 0) {
      await idbDeleteKeys(db, toDelete);
    }
  } catch {
    // Non-fatal
  }
}

function schedulePrune() {
  if (pruneTimer !== null) return;
  const setTimer = typeof window !== "undefined" ? window.setTimeout : setTimeout;
  pruneTimer = setTimer(() => {
    pruneTimer = null;
    void pruneIndexedDb();
  }, 1500);
}

async function idbPut(fileId: string, tier: MediaTier, blob: Blob): Promise<void> {
  const db = await openIdb();
  if (!db) return;

  let buffer: ArrayBuffer;
  try {
    buffer = await blob.arrayBuffer();
  } catch {
    return;
  }

  const record: MediaIdbRecord = {
    key: `${fileId}:${tier}`,
    fileId,
    tier,
    buffer,
    mimeType: blob.type || "image/webp",
    bytes: buffer.byteLength || blob.size,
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
 * Starts (or joins) a ref-counted media request. Call `release()` when the consumer no
 * longer needs the result (e.g. tile unmounted): once the last subscriber releases, a queued
 * request is dropped and an in-flight network fetch is aborted.
 */
function requestMedia(
  fileId: string,
  tier: MediaTier,
  options?: { forceUpgrade?: boolean }
): { promise: Promise<string | null>; release: () => void } {
  const forceUpgrade = Boolean(options?.forceUpgrade);
  if (!forceUpgrade) {
    const warm = peekMediaUrl(fileId, tier);
    if (warm) return { promise: Promise.resolve(warm), release: () => {} };
  }

  const inflightKey = forceUpgrade ? `${fileId}:${tier}:upgrade` : `${fileId}:${tier}`;
  let request = inflight.get(inflightKey);
  if (request) {
    request.subscribers += 1;
  } else {
    request = startMediaRequest(inflightKey, fileId, tier, forceUpgrade);
  }

  const active = request;
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    active.subscribers -= 1;
    if (active.subscribers > 0 || active.state === "done") return;

    // Last subscriber gone: detach so new requesters start fresh, then cancel.
    // Never abort active preview/original requests (user explicitly opened them; aborting on
    // transient React re-renders causes Firefox NS_BINDING_ABORTED).
    if (tier === "preview" || tier === "original") {
      if (active.dequeue) {
        if (inflight.get(active.key) === active) inflight.delete(active.key);
        active.dequeue();
      }
      return;
    }
    if (inflight.get(active.key) === active) inflight.delete(active.key);
    if (active.dequeue) {
      active.dequeue();
    } else if (active.state === "active") {
      active.controller.abort();
    }
  };
  return { promise: active.promise, release };
}

function startMediaRequest(
  inflightKey: string,
  fileId: string,
  tier: MediaTier,
  forceUpgrade: boolean
): MediaRequest {
  const request: MediaRequest = {
    key: inflightKey,
    subscribers: 1,
    controller: new AbortController(),
    state: "idb",
    dequeue: null,
    promise: Promise.resolve(null),
  };

  const isCancelled = () => request.subscribers <= 0;

  request.promise = (async (): Promise<string | null> => {
    let slotHeld = false;
    try {
      const isCompactMobile = typeof window !== "undefined" && window.innerWidth < 768;
      const shouldPreDecode = tier === "preview" || (tier === "original" && !isCompactMobile);

      if (!forceUpgrade) {
        const rec = await idbGet(`${fileId}:${tier}`);
        const restoredBlob = rec?.buffer
          ? new Blob([rec.buffer], { type: rec.mimeType || "image/webp" })
          : rec?.blob && rec.blob.size > 0
            ? rec.blob
            : null;
        if (restoredBlob && restoredBlob.size > 0) {
          const objectUrl = URL.createObjectURL(restoredBlob);
          const img = shouldPreDecode ? await preDecodeImage(objectUrl) : undefined;
          setTier1(fileId, tier, {
            objectUrl,
            img,
            isFinal: true,
            bytes: rec?.bytes || restoredBlob.size,
          });
          if (rec) void idbTouch(rec);
          return objectUrl;
        }
      }

      if (isCancelled()) return null;

      request.state = "queued";
      slotHeld = await acquireFetchSlot(request, tier);
      if (!slotHeld || isCancelled()) return null;
      request.state = "active";

      const signal =
        tier === "preview" || tier === "original" ? undefined : request.controller.signal;
      let blob: Blob | null = null;
      let isFinal = tier === "original";

      const fetchViaNativeFallback = async (): Promise<{ blob: Blob; isFinal: boolean } | null> => {
        if (typeof fetch !== "function") return null;
        const base = useNetworkStore.getState().getActiveUrl().replace(/\/+$/, "");
        const token = getAccessToken();
        const url =
          tier === "original"
            ? `${base}/v1/files/${fileId}/download?inline=1`
            : tier === "thumb_sm"
              ? `${base}/v1/files/${fileId}/thumb?size=sm`
              : `${base}/v1/files/${fileId}/${tier}`;
        const headers: Record<string, string> = {
          Accept: "image/*,*/*;q=0.8",
        };
        if (token) {
          headers.Authorization = `Bearer ${token}`;
        }
        const resp = await fetch(url, {
          method: "GET",
          headers,
          cache: "no-store",
          signal,
        });
        if (!resp.ok) return null;
        const b = await resp.blob();
        if (!b || b.size === 0) return null;
        const variantHeader = (resp.headers.get("x-fanvault-variant") ?? "").toLowerCase();
        const cacheControl = (resp.headers.get("cache-control") ?? "").toLowerCase();
        return {
          blob: b,
          isFinal: tier === "original" || variantHeader === "ready" || cacheControl.includes("immutable"),
        };
      };

      try {
        const res =
          tier === "original"
            ? await apiClient.get<Blob>(`/v1/files/${fileId}/download`, {
              params: { inline: 1 },
              headers: { Accept: "image/*,*/*;q=0.8" },
              responseType: "blob",
              signal,
            })
            : tier === "thumb_sm"
              ? await apiClient.get<Blob>(`/v1/files/${fileId}/thumb`, {
                params: { size: "sm" },
                headers: { Accept: "image/*,*/*;q=0.8" },
                responseType: "blob",
                signal,
              })
              : await apiClient.get<Blob>(`/v1/files/${fileId}/${tier}`, {
                headers: { Accept: "image/*,*/*;q=0.8" },
                responseType: "blob",
                signal,
              });
        const candidate = res.data;
        if (candidate instanceof Blob && candidate.size > 0) {
          blob = candidate;
          if (tier !== "original") {
            const headersObj = (res.headers ?? {}) as Record<string, unknown> & {
              get?: (name: string) => unknown;
            };
            const variantHeader = readHeaderValue(headersObj, "x-fanvault-variant");
            const cacheControl = readHeaderValue(headersObj, "cache-control");
            isFinal = variantHeader === "ready" || cacheControl.includes("immutable");
          }
        }
      } catch (err) {
        // Fallback to native fetch (cache: no-store) when XHR aborts / fails without HTTP status
        // (e.g. Firefox NS_BINDING_ABORTED on cached immutable XHR blobs)
        const hasStatus = Boolean(
          err && typeof err === "object" && "status" in err && typeof (err as { status?: unknown }).status === "number"
        );
        if (!hasStatus && !signal?.aborted) {
          const fallback = await fetchViaNativeFallback().catch(() => null);
          if (fallback) {
            blob = fallback.blob;
            isFinal = fallback.isFinal;
          }
        }
      }

      if (!(blob instanceof Blob) || blob.size === 0) {
        return null;
      }

      const objectUrl = URL.createObjectURL(blob);
      const img = shouldPreDecode ? await preDecodeImage(objectUrl) : undefined;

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

      const shouldPersistIdb =
        isFinal && (tier !== "original" || blob.size <= IDB_MAX_ORIGINAL_ITEM_BYTES);
      if (shouldPersistIdb) {
        void idbPut(fileId, tier, blob);
      }

      return objectUrl;
    } catch {
      return null;
    } finally {
      request.state = "done";
      request.dequeue = null;
      if (slotHeld) releaseFetchSlot();
      if (inflight.get(inflightKey) === request) inflight.delete(inflightKey);
    }
  })();

  inflight.set(inflightKey, request);
  return request;
}

/**
 * Resolves a media variant via Tier-1 RAM LRU -> Tier-2 IndexedDB -> bounded authenticated fetch.
 * Callers of this function are never cancelled (use `useCachedMedia` for unmount cancellation).
 */
export async function getMediaUrl(
  fileId: string,
  tier: MediaTier,
  options?: { forceUpgrade?: boolean }
): Promise<string | null> {
  return requestMedia(fileId, tier, options).promise;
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
  // Never allocate extra memory for videos / non-images / huge images (Android WebView OOM).
  if (!file.type.startsWith("image/")) return;
  if (file.size > IDB_MAX_ORIGINAL_ITEM_BYTES) return;
  const canRenderOriginal = isBrowserRenderableOriginal(file.type, file.name);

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
  if (canRenderOriginal) {
    setTier1(fileId, "original", {
      objectUrl: fullUrl,
      isFinal: true,
      bytes: file.size,
    });
    if (file.size <= IDB_MAX_ORIGINAL_ITEM_BYTES) {
      void idbPut(fileId, "original", file);
    }
  }

  void preDecodeImage(fullUrl).then((decoded) => {
    if (!decoded) return;
    const prevEntry = tier1Maps.preview.get(fileId);
    if (prevEntry && prevEntry.objectUrl === fullUrl) {
      prevEntry.img = decoded;
    }
    const origEntry = tier1Maps.original.get(fileId);
    if (origEntry && origEntry.objectUrl === fullUrl) {
      origEntry.img = decoded;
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
    for (const tier of ALL_TIERS) {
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
        for (const tier of ALL_TIERS) {
          store.delete(`${fileId}:${tier}`);
        }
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
    for (const tier of ALL_TIERS) {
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
        const totalBytes = records.reduce(
          (sum, r) => sum + (r.bytes || r.buffer?.byteLength || r.blob?.size || 0),
          0
        );
        resolve({ count: records.length, totalBytes });
      };
      req.onerror = () => resolve({ count: 0, totalBytes: 0 });
    } catch {
      resolve({ count: 0, totalBytes: 0 });
    }
  });
}

export async function clearMediaCache(): Promise<void> {
  for (const request of inflight.values()) {
    request.subscribers = 0;
    if (request.dequeue) {
      request.dequeue();
    } else if (request.state === "active") {
      request.controller.abort();
    }
  }
  inflight.clear();
  for (const tier of ALL_TIERS) {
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

function isThumbTier(tier: MediaTier): boolean {
  return tier === "thumb" || tier === "thumb_sm";
}

export type CachedMediaStatus = "idle" | "loading" | "ready" | "pending" | "error";

export function useCachedMedia(
  fileId: string | null,
  tier: MediaTier,
  thumbStatus?: string
): { url: string | null; status: CachedMediaStatus; isSyncHit: boolean } {
  const effectiveThumbStatus = tier === "original" ? undefined : thumbStatus;
  const shouldSkip = !fileId || (isThumbTier(tier) && effectiveThumbStatus === "none");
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
        : effectiveThumbStatus === "pending"
          ? "pending"
          : "loading",
  }));

  useEffect(() => {
    if (!fileId || (isThumbTier(tier) && effectiveThumbStatus === "none")) {
      setState({ fileId, tier, url: null, status: "idle" });
      return;
    }

    let cancelled = false;
    const releases: Array<() => void> = [];
    const releaseAll = () => {
      cancelled = true;
      for (const release of releases) release();
    };
    const warmUrl = peekMediaUrl(fileId, tier);
    const alreadyFinal = isMediaFinal(fileId, tier);

    if (warmUrl) {
      setState({ fileId, tier, url: warmUrl, status: "ready" });

      if (effectiveThumbStatus === "ready" && !alreadyFinal) {
        const upgrade = requestMedia(fileId, tier, { forceUpgrade: true });
        releases.push(upgrade.release);
        void upgrade.promise.then((upgraded) => {
          if (!cancelled && upgraded) {
            setState({ fileId, tier, url: upgraded, status: "ready" });
          }
        });
      }
      return releaseAll;
    }

    setState({
      fileId,
      tier,
      url: null,
      status: effectiveThumbStatus === "pending" ? "pending" : "loading",
    });

    // Acquire a ref-counted handle: unmounting (fast scroll) drops queued / aborts in-flight fetches.
    const handle = requestMedia(fileId, tier);
    releases.push(handle.release);
    void handle.promise.then((resolved) => {
      if (cancelled) return;
      if (resolved) {
        setState({ fileId, tier, url: resolved, status: "ready" });
      } else {
        setState({
          fileId,
          tier,
          url: null,
          status: effectiveThumbStatus === "pending" ? "pending" : "error",
        });
      }
    });

    return releaseAll;
  }, [fileId, tier, effectiveThumbStatus]);

  if (state.fileId === fileId && state.tier === tier) {
    return {
      url: state.url,
      status: state.status,
      isSyncHit: Boolean(syncHit && state.url === syncHit),
    };
  }

  return {
    url: syncHit,
    status: shouldSkip
      ? "idle"
      : syncHit
        ? "ready"
        : effectiveThumbStatus === "pending"
          ? "pending"
          : "loading",
    isSyncHit: Boolean(syncHit),
  };
}
