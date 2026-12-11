import type { SWRConfiguration } from "swr";
import { ApiError } from "./apiError";

const nonRetryableStatuses = new Set([401, 403, 404]);

export const CACHE_PREFIX = "fanvault.cache.";
export const AUTH_CHECKED_AT_KEY = "fanvault.authCheckedAt";

interface PersistedEnvelope<T> {
  data: T;
  updatedAt: number;
}

export function readPersistedCache<T>(
  storageKey: string,
  maxAgeMs: number
): { data: T; fresh: boolean } | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedEnvelope<T>>;
    if (!parsed || parsed.data === undefined || typeof parsed.updatedAt !== "number") {
      return null;
    }
    const fresh = Date.now() - parsed.updatedAt < maxAgeMs;
    return { data: parsed.data, fresh };
  } catch {
    return null;
  }
}

export function writePersistedCache<T>(storageKey: string, data: T): void {
  if (typeof window === "undefined") return;
  try {
    const payload: PersistedEnvelope<T> = { data, updatedAt: Date.now() };
    window.localStorage.setItem(storageKey, JSON.stringify(payload));
  } catch {
    // Ignore quota / private-mode storage errors
  }
}

export function removePersistedCache(storageKey: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(storageKey);
  } catch {
    // Ignore storage errors
  }
}

export function clearAllPersistedCaches(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(AUTH_CHECKED_AT_KEY);
    const toRemove: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (k && k.startsWith(CACHE_PREFIX)) {
        toRemove.push(k);
      }
    }
    for (const k of toRemove) {
      window.localStorage.removeItem(k);
    }
  } catch {
    // Ignore storage errors
  }
}

export const swrConfig: SWRConfiguration = {
  suspense: false,
  dedupingInterval: 60_000,
  revalidateOnFocus: false,
  revalidateOnReconnect: false,
  revalidateIfStale: false,
  shouldRetryOnError: true,
  errorRetryCount: 2,
  errorRetryInterval: 1500,
  onErrorRetry: (error, _key, _config, revalidate, { retryCount }) => {
    if (error instanceof ApiError && error.status && nonRetryableStatuses.has(error.status)) {
      return;
    }

    if (retryCount >= 2) {
      return;
    }

    window.setTimeout(() => {
      void revalidate({ retryCount });
    }, Math.min(5000, (retryCount + 1) * 1500));
  },
};
