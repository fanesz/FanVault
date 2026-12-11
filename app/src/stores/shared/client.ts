import type { APIFieldError, APIResponse } from "@types";
import axios, {
  AxiosError,
  AxiosInstance,
  AxiosRequestConfig,
  InternalAxiosRequestConfig,
  isAxiosError,
} from "axios";
import { useNetworkStore } from "@stores/network/network.store";
import { transformKeysToCamelCase, transformKeysToSnakeCase } from "@utils/caseTransform";
import { ApiError } from "./apiError";
import {
  clearSession,
  getAccessToken,
  getRefreshToken,
  setTokens,
} from "./session";

type RefreshResponse = APIResponse<{ accessToken: string; refreshToken: string }>;
type RetryRequestConfig = InternalAxiosRequestConfig & {
  _retry?: boolean;
  _failoverRetried?: boolean;
};

const PROACTIVE_REFRESH_MARGIN_MS = 90_000;

let isRefreshing = false;
let failedRequestsQueue: Array<{
  resolve: (token: string) => void;
  reject: (error: unknown) => void;
}> = [];

function getJwtExpiryMs(token: string): number | null {
  try {
    const parts = token.split(".");
    if (parts.length < 2) return null;
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), "=");
    const payload = JSON.parse(atob(padded)) as { exp?: unknown };
    return typeof payload.exp === "number" && Number.isFinite(payload.exp)
      ? payload.exp * 1000
      : null;
  } catch {
    return null;
  }
}

function isAuthEndpoint(url?: string): boolean {
  return Boolean(url?.includes("/auth/login") || url?.includes("/auth/refresh"));
}

function isBinaryPayload(data: unknown): boolean {
  return (
    data instanceof FormData ||
    data instanceof Blob ||
    data instanceof ArrayBuffer ||
    ArrayBuffer.isView(data)
  );
}

function normalizeApiError(error: unknown): ApiError {
  if (error instanceof ApiError) {
    return error;
  }

  if (isAxiosError(error)) {
    const rawData = error.response?.data;
    const errorData =
      rawData && typeof rawData === "object" && !(rawData instanceof Blob)
        ? transformKeysToCamelCase<Partial<APIResponse>>(rawData)
        : null;
    const message = errorData?.message || error.message || "Gagal terhubung ke server";

    return new ApiError(message, {
      status: error.response?.status,
      errors: (errorData?.errors as APIFieldError[] | undefined) ?? [],
      response: errorData ?? rawData,
    });
  }

  if (error instanceof Error) {
    return new ApiError(error.message);
  }

  return new ApiError("Terjadi kesalahan jaringan");
}

async function refreshAccessTokenRequest(): Promise<string> {
  const refreshToken = getRefreshToken();
  if (!refreshToken) {
    clearSession();
    throw new ApiError("Sesi berakhir, silakan masuk kembali", { status: 401 });
  }

  const baseURL = useNetworkStore.getState().getActiveUrl();
  const refreshClient = axios.create({
    baseURL,
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
    },
  });

  try {
    const response = await refreshClient.post<RefreshResponse>("/v1/auth/refresh", {
      refresh_token: refreshToken,
    });
    const data = transformKeysToCamelCase<RefreshResponse>(response.data);
    const nextAccess = data.data?.accessToken;
    const nextRefresh = data.data?.refreshToken;

    if (!data.success || !nextAccess || !nextRefresh) {
      throw new ApiError(data.message || "Sesi gagal diperbarui", {
        errors: data.errors,
        response: data,
      });
    }

    setTokens(nextAccess, nextRefresh);
    return nextAccess;
  } catch (error) {
    const normalized = normalizeApiError(error);
    // Only clear session when the server explicitly rejected the refresh token (401/403)
    // AND the user hasn't already logged in with a newer token in the meantime.
    if (
      (normalized.status === 401 || normalized.status === 403) &&
      getRefreshToken() === refreshToken
    ) {
      clearSession();
    }
    throw normalized;
  }
}

function runDeduplicatedRefresh(): Promise<string> {
  if (isRefreshing) {
    return new Promise<string>((resolve, reject) => {
      failedRequestsQueue.push({ resolve, reject });
    });
  }

  isRefreshing = true;

  return refreshAccessTokenRequest()
    .then((newAccessToken) => {
      const queue = failedRequestsQueue;
      failedRequestsQueue = [];
      queue.forEach((callback) => {
        callback.resolve(newAccessToken);
      });
      return newAccessToken;
    })
    .catch((refreshError) => {
      const queue = failedRequestsQueue;
      failedRequestsQueue = [];
      queue.forEach((callback) => {
        callback.reject(refreshError);
      });
      throw refreshError;
    })
    .finally(() => {
      isRefreshing = false;
    });
}

export async function ensureFreshAccessToken(options?: {
  force?: boolean;
}): Promise<string | null> {
  const current = getAccessToken();
  if (!options?.force && current) {
    const expMs = getJwtExpiryMs(current);
    if (expMs === null || expMs - Date.now() >= PROACTIVE_REFRESH_MARGIN_MS) {
      return current;
    }
  }

  if (!getRefreshToken()) {
    return current ?? null;
  }

  try {
    return await runDeduplicatedRefresh();
  } catch {
    return null;
  }
}

export const apiClient: AxiosInstance = axios.create({
  headers: {
    Accept: "application/json",
  },
});

apiClient.interceptors.request.use((config) => {
  if (!config.baseURL) {
    config.baseURL = useNetworkStore.getState().getActiveUrl();
  }

  if (config.data && !isBinaryPayload(config.data) && typeof config.data === "object") {
    config.data = transformKeysToSnakeCase(config.data);
    if (!config.headers["Content-Type"]) {
      config.headers["Content-Type"] = "application/json";
    }
  }

  if (config.params && typeof config.params === "object") {
    config.params = transformKeysToSnakeCase(config.params);
  }

  if (!isAuthEndpoint(config.url)) {
    const accessToken = getAccessToken();
    if (accessToken) {
      config.headers.Authorization = `Bearer ${accessToken}`;
    }
  }

  return config;
});

apiClient.interceptors.response.use(
  (response) => {
    const rt = response.config.responseType;
    if (rt !== "blob" && rt !== "arraybuffer" && response.data) {
      response.data = transformKeysToCamelCase(response.data);
    }
    return response;
  },
  async (error: AxiosError) => {
    const originalRequest = error.config as RetryRequestConfig | undefined;

    // Silent failover from LAN to Internet when connection drops (e.g. left home Wi-Fi)
    if (
      !error.response &&
      error.code !== "ERR_CANCELED" &&
      originalRequest &&
      !originalRequest._failoverRetried
    ) {
      const switched = useNetworkStore.getState().failoverToRemote();
      if (switched) {
        originalRequest._failoverRetried = true;
        originalRequest.baseURL = useNetworkStore.getState().getActiveUrl();
        return apiClient(originalRequest);
      }
    }

    if (
      error.response?.status === 401 &&
      originalRequest &&
      !originalRequest._retry &&
      !isAuthEndpoint(originalRequest.url) &&
      getRefreshToken()
    ) {
      originalRequest._retry = true;

      try {
        const newAccessToken = await runDeduplicatedRefresh();
        originalRequest.headers.Authorization = `Bearer ${newAccessToken}`;
        return apiClient(originalRequest);
      } catch (refreshError) {
        return Promise.reject(refreshError);
      }
    }

    return Promise.reject(normalizeApiError(error));
  }
);

export async function request<T>(config: AxiosRequestConfig): Promise<APIResponse<T>> {
  const response = await apiClient.request<APIResponse<T>>(config);
  const data = response.data;

  if (!data.success) {
    throw new ApiError(data.message || "Permintaan gagal", {
      status: response.status,
      errors: data.errors,
      response: data,
    });
  }

  return data;
}

export function buildMediaUrl(
  fileId: string,
  tier: "thumb_sm" | "thumb" | "preview" | "download" | "stream",
  options?: { inline?: boolean; baseUrl?: string; token?: string; audio?: number }
): string {
  const base = options?.baseUrl || useNetworkStore.getState().getActiveUrl();
  const token = options?.token || getAccessToken();
  const params = new URLSearchParams();
  if (tier === "thumb_sm") params.set("size", "sm");
  if (token) params.set("token", token);
  if (tier === "download" && options?.inline) params.set("inline", "1");
  if (tier === "stream" && options?.audio !== undefined) params.set("audio", String(options.audio));
  const qs = params.toString();
  const endpoint = tier === "thumb_sm" ? "thumb" : tier;
  return `${base}/v1/files/${fileId}/${endpoint}${qs ? `?${qs}` : ""}`;
}

export function buildAudioTrackUrl(
  fileId: string,
  streamIndex: number,
  options?: { baseUrl?: string; token?: string }
): string {
  const base = options?.baseUrl || useNetworkStore.getState().getActiveUrl();
  const token = options?.token || getAccessToken();
  const params = new URLSearchParams();
  if (token) params.set("token", token);
  const qs = params.toString();
  return `${base}/v1/files/${fileId}/audio/${streamIndex}${qs ? `?${qs}` : ""}`;
}

export function buildTrashThumbUrl(fileId: string): string {
  const base = useNetworkStore.getState().getActiveUrl();
  const token = getAccessToken();
  const params = new URLSearchParams();
  if (token) params.set("token", token);
  const qs = params.toString();
  return `${base}/v1/admin/trash/files/${fileId}/thumb${qs ? `?${qs}` : ""}`;
}
