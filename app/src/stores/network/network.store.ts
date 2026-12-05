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

const STORAGE_KEY = "fanvault.network";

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
    const isTauri = "__TAURI_INTERNALS__" in window;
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
    localUrl = "http://127.0.0.1:3000";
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
  serverId: string | null;
  latencyMs: number | null;
  lastCheckedAt: number | null;
  setEndpoints: (localUrl: string, remoteUrl: string) => Promise<void>;
  probeBestEndpoint: (fetchImpl?: typeof fetch) => Promise<NetworkMode>;
  failoverToRemote: () => boolean;
  discoverLanViaTauri: () => Promise<DiscoveredLanServer[]>;
  getActiveUrl: () => string;
}

const initial = getDefaultUrls();

export const useNetworkStore = create<NetworkState>((set, get) => ({
  localUrl: initial.localUrl,
  remoteUrl: initial.remoteUrl,
  activeUrl: initial.localUrl || initial.remoteUrl || "http://127.0.0.1:3000",
  mode: "probing",
  serverId: null,
  latencyMs: null,
  lastCheckedAt: null,

  getActiveUrl: () => {
    const state = get();
    return state.activeUrl || state.localUrl || state.remoteUrl || "http://127.0.0.1:3000";
  },

  setEndpoints: async (rawLocal: string, rawRemote: string) => {
    const localUrl = normalizeServerUrl(rawLocal);
    const remoteUrl = normalizeServerUrl(rawRemote);
    saveNetworkConfig({ localUrl, remoteUrl });
    set({
      localUrl,
      remoteUrl,
      activeUrl: localUrl || remoteUrl || "http://127.0.0.1:3000",
    });
    await get().probeBestEndpoint();
  },

  probeBestEndpoint: async (fetchImpl: typeof fetch = fetch) => {
    const { localUrl, remoteUrl } = get();
    set({ mode: "probing" });

    // Priority 1: Try LAN local server with fast 450ms timeout
    if (localUrl) {
      const localRes = await probeEndpoint(localUrl, 450, fetchImpl);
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

    set({
      activeUrl: localUrl || remoteUrl || "http://127.0.0.1:3000",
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

  discoverLanViaTauri: async () => {
    if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) {
      return [];
    }
    try {
      const found = await invoke<DiscoveredLanServer[]>("discover_lan_server");
      if (found.length > 0 && !get().localUrl) {
        await get().setEndpoints(found[0].url, get().remoteUrl);
      }
      return found;
    } catch {
      return [];
    }
  },
}));
