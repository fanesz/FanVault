import { create } from "zustand";
import { invoke } from "@tauri-apps/api/core";

export type NetworkMode = "local" | "remote" | "offline" | "probing";

interface PersistedNetworkConfig {
  localUrl: string;
  remoteUrl: string;
}

interface HealthPayload {
  success?: boolean;
  data?: {
    server_id?: string;
    serverId?: string;
    name?: string;
    version?: string;
  };
}

export interface DiscoveredLanServer {
  url: string;
  server_id?: string | null;
  host: string;
  port: number;
}

export interface DiscoverLanOptions {
  autoApply?: boolean;
  retryUntilMs?: number;
}

export interface ProbeOptions {
  skipAutoDiscover?: boolean;
  silent?: boolean;
}

const STORAGE_KEY = "fanvault.network";
const DEFAULT_LOOPBACK_URL = "http://192.168.18.100:7103";
const DEFAULT_DISCOVER_RETRY_MS = 8000;
const DISCOVER_RETRY_BACKOFF_MS = 500;

let activeDiscoveryPromise: Promise<DiscoveredLanServer[]> | null = null;

function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export function isDefaultLoopbackUrl(url: string): boolean {
  const clean = normalizeServerUrl(url);
  return (
    !clean ||
    clean === DEFAULT_LOOPBACK_URL ||
    clean === "http://127.0.0.1:7103" ||
    clean === "http://localhost:7103" ||
    clean === "http://127.0.0.1:3000"
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function normalizeServerUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
    return trimmed;
  }
  return `http://${trimmed}`;
}

export function isLocalHostname(hostname: string): boolean {
  if (!hostname) return false;
  if (hostname === "localhost" || hostname === "127.0.0.1" || hostname.endsWith(".local")) {
    return true;
  }
  if (/^192\.168\./.test(hostname) || /^10\./.test(hostname)) {
    return true;
  }
  const match172 = hostname.match(/^172\.(\d+)\./);
  if (match172) {
    const second = Number(match172[1]);
    return second >= 16 && second <= 31;
  }
  return false;
}

function getDefaultUrls(): PersistedNetworkConfig {
  const envLocal = (import.meta.env.VITE_LOCAL_API_URL as string | undefined) || "";
  const envRemote = (import.meta.env.VITE_REMOTE_API_URL as string | undefined) || "";

  let localUrl = normalizeServerUrl(envLocal);
  let remoteUrl = normalizeServerUrl(envRemote);

  if (typeof window !== "undefined") {
    try {
      const savedRaw = window.localStorage.getItem(STORAGE_KEY);
      if (savedRaw) {
        const parsed = JSON.parse(savedRaw) as Partial<PersistedNetworkConfig>;
        if (parsed.localUrl !== undefined) localUrl = normalizeServerUrl(parsed.localUrl);
        if (parsed.remoteUrl !== undefined) remoteUrl = normalizeServerUrl(parsed.remoteUrl);
      }
    } catch {
      // ignore corrupted storage
    }

    const origin = window.location.origin;
    const isTauri = isTauriRuntime();
    if (!isTauri && origin.startsWith("http")) {
      const host = window.location.hostname;
      if (isLocalHostname(host) && !localUrl && window.location.port !== "1420") {
        localUrl = origin;
      } else if (!isLocalHostname(host) && !remoteUrl) {
        remoteUrl = origin;
      }
    }
  }

  if (!localUrl && !remoteUrl) {
    localUrl = DEFAULT_LOOPBACK_URL;
  }

  return { localUrl, remoteUrl };
}

function saveNetworkConfig(cfg: PersistedNetworkConfig) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    // ignore storage errors
  }
}

export async function probeEndpoint(
  baseUrl: string,
  timeoutMs: number,
  fetchImpl: typeof fetch = fetch
): Promise<{ ok: boolean; serverId: string | null; latencyMs: number }> {
  const clean = normalizeServerUrl(baseUrl);
  if (!clean) {
    return { ok: false, serverId: null, latencyMs: 0 };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const start = performance.now();

  try {
    const resp = await fetchImpl(`${clean}/v1/health`, {
      method: "GET",
      signal: controller.signal,
      cache: "no-store",
    });
    if (!resp.ok) {
      return { ok: false, serverId: null, latencyMs: 0 };
    }
    const json = (await resp.json()) as HealthPayload;
    const serverId = json.data?.server_id ?? json.data?.serverId ?? null;
    if (!json.success || !serverId) {
      return { ok: false, serverId: null, latencyMs: 0 };
    }
    return {
      ok: true,
      serverId,
      latencyMs: Math.max(1, Math.round(performance.now() - start)),
    };
  } catch {
    return { ok: false, serverId: null, latencyMs: 0 };
  } finally {
    clearTimeout(timer);
  }
}

interface NetworkState {
  localUrl: string;
  remoteUrl: string;
  activeUrl: string;
  mode: NetworkMode;
  isAutoDiscovering: boolean;
  serverId: string | null;
  latencyMs: number | null;
  lastCheckedAt: number | null;
  setEndpoints: (localUrl: string, remoteUrl: string) => Promise<void>;
  probeBestEndpoint: (fetchImpl?: typeof fetch, options?: ProbeOptions) => Promise<NetworkMode>;
  failoverToRemote: () => boolean;
  discoverLanViaTauri: (options?: DiscoverLanOptions) => Promise<DiscoveredLanServer[]>;
  getActiveUrl: () => string;
}

const initial = getDefaultUrls();

export const useNetworkStore = create<NetworkState>((set, get) => ({
  localUrl: initial.localUrl,
  remoteUrl: initial.remoteUrl,
  activeUrl: initial.localUrl || initial.remoteUrl || DEFAULT_LOOPBACK_URL,
  mode: "probing",
  isAutoDiscovering: false,
  serverId: null,
  latencyMs: null,
  lastCheckedAt: null,

  getActiveUrl: () => {
    const state = get();
    return state.activeUrl || state.localUrl || state.remoteUrl || DEFAULT_LOOPBACK_URL;
  },

  setEndpoints: async (rawLocal: string, rawRemote: string) => {
    const localUrl = normalizeServerUrl(rawLocal);
    const remoteUrl = normalizeServerUrl(rawRemote);
    saveNetworkConfig({ localUrl, remoteUrl });
    set({
      localUrl,
      remoteUrl,
      activeUrl: localUrl || remoteUrl || DEFAULT_LOOPBACK_URL,
    });
    await get().probeBestEndpoint(fetch, {
      skipAutoDiscover: Boolean(localUrl || remoteUrl),
    });
  },

  probeBestEndpoint: async (fetchImpl: typeof fetch = fetch, options?: ProbeOptions) => {
    const { localUrl, remoteUrl, mode: prevMode } = get();
    const preserveConnectedBadge =
      Boolean(options?.silent) && (prevMode === "local" || prevMode === "remote");
    if (!preserveConnectedBadge) {
      set({ mode: "probing" });
    }

    // Priority 1: Try LAN local server with fast 600ms timeout
    if (localUrl) {
      const localRes = await probeEndpoint(localUrl, 600, fetchImpl);
      if (localRes.ok) {
        set({
          activeUrl: localUrl,
          mode: "local",
          serverId: localRes.serverId,
          latencyMs: localRes.latencyMs,
          lastCheckedAt: Date.now(),
        });
        return "local";
      }
    }

    // Priority 2: Fallback to Internet URL
    if (remoteUrl) {
      const remoteRes = await probeEndpoint(remoteUrl, 4500, fetchImpl);
      if (remoteRes.ok) {
        set({
          activeUrl: remoteUrl,
          mode: "remote",
          serverId: remoteRes.serverId,
          latencyMs: remoteRes.latencyMs,
          lastCheckedAt: Date.now(),
        });
        return "remote";
      }
    }

    // Priority 3: On native Tauri builds, automatically discover LAN server with retry
    // before reporting offline (replaces unreachable/default 127.0.0.1:3000 too).
    if (!options?.skipAutoDiscover && isTauriRuntime()) {
      const found = await get().discoverLanViaTauri({
        autoApply: false,
        retryUntilMs: DEFAULT_DISCOVER_RETRY_MS,
      });
      if (found.length > 0) {
        const discoveredUrl = normalizeServerUrl(found[0].url);
        const currentRemote = get().remoteUrl;
        saveNetworkConfig({ localUrl: discoveredUrl, remoteUrl: currentRemote });
        set({
          localUrl: discoveredUrl,
          activeUrl: discoveredUrl,
        });

        const discoveredRes = await probeEndpoint(discoveredUrl, 1500, fetchImpl);
        if (discoveredRes.ok) {
          set({
            localUrl: discoveredUrl,
            activeUrl: discoveredUrl,
            mode: "local",
            serverId: discoveredRes.serverId,
            latencyMs: discoveredRes.latencyMs,
            lastCheckedAt: Date.now(),
          });
          return "local";
        }
      }
    }

    const latest = get();
    set({
      activeUrl: latest.localUrl || latest.remoteUrl || DEFAULT_LOOPBACK_URL,
      mode: "offline",
      latencyMs: null,
      lastCheckedAt: Date.now(),
    });
    return "offline";
  },

  failoverToRemote: () => {
    const { mode, remoteUrl, activeUrl } = get();
    if (remoteUrl && (mode === "local" || activeUrl !== remoteUrl)) {
      set({
        activeUrl: remoteUrl,
        mode: "remote",
        lastCheckedAt: Date.now(),
      });
      return true;
    }
    return false;
  },

  discoverLanViaTauri: async (options?: DiscoverLanOptions) => {
    if (!isTauriRuntime()) {
      return [];
    }

    const autoApply = options?.autoApply ?? true;
    const retryUntilMs = Math.max(1000, options?.retryUntilMs ?? DEFAULT_DISCOVER_RETRY_MS);

    if (activeDiscoveryPromise) {
      const found = await activeDiscoveryPromise;
      if (autoApply && found.length > 0) {
        const discoveredUrl = normalizeServerUrl(found[0].url);
        if (discoveredUrl && discoveredUrl !== get().localUrl) {
          await get().setEndpoints(discoveredUrl, get().remoteUrl);
        }
      }
      return found;
    }

    const runDiscovery = (async (): Promise<DiscoveredLanServer[]> => {
      set({ isAutoDiscovering: true });
      const deadline = Date.now() + retryUntilMs;

      try {
        let attempt = 0;
        while (attempt === 0 || Date.now() < deadline) {
          attempt += 1;
          try {
            const found = await invoke<DiscoveredLanServer[]>("discover_lan_server");
            if (found.length > 0) {
              return found;
            }
          } catch {
            // Retry until deadline in case Wi-Fi / mDNS is still settling
          }

          const remaining = deadline - Date.now();
          if (remaining <= DISCOVER_RETRY_BACKOFF_MS) {
            break;
          }
          await sleep(Math.min(DISCOVER_RETRY_BACKOFF_MS, remaining));
        }

        return [];
      } finally {
        set({ isAutoDiscovering: false });
        activeDiscoveryPromise = null;
      }
    })();

    activeDiscoveryPromise = runDiscovery;
    const found = await runDiscovery;

    if (autoApply && found.length > 0) {
      const discoveredUrl = normalizeServerUrl(found[0].url);
      if (discoveredUrl) {
        await get().setEndpoints(discoveredUrl, get().remoteUrl);
      }
    }

    return found;
  },
}));
