const ACCESS_TOKEN_KEY = "fanvault.accessToken";
const REFRESH_TOKEN_KEY = "fanvault.refreshToken";
const USER_KEY = "fanvault.user";

// In-memory mirror so auth never breaks if iOS Safari/PWA localStorage throws QuotaExceededError
let memAccessToken: string | null = null;
let memRefreshToken: string | null = null;
let memUser: unknown = null;

function safeGetItem(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSetItem(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Keep in-memory fallback intact if storage quota is full
  }
}

function safeRemoveItem(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // Ignore storage errors
  }
}

export function getAccessToken(): string | null {
  return memAccessToken ?? safeGetItem(ACCESS_TOKEN_KEY);
}

export function setAccessToken(token: string): void {
  memAccessToken = token;
  safeSetItem(ACCESS_TOKEN_KEY, token);
}

export function getRefreshToken(): string | null {
  return memRefreshToken ?? safeGetItem(REFRESH_TOKEN_KEY);
}

export function setRefreshToken(token: string): void {
  memRefreshToken = token;
  safeSetItem(REFRESH_TOKEN_KEY, token);
}

export function setTokens(accessToken: string, refreshToken: string): void {
  setAccessToken(accessToken);
  setRefreshToken(refreshToken);
}

export function clearSession(): void {
  memAccessToken = null;
  memRefreshToken = null;
  memUser = null;
  safeRemoveItem(ACCESS_TOKEN_KEY);
  safeRemoveItem(REFRESH_TOKEN_KEY);
  safeRemoveItem(USER_KEY);
}

export function clearAccessToken(): void {
  clearSession();
}

export function hasAccessToken(): boolean {
  return Boolean(getAccessToken() || getRefreshToken());
}

export function getCachedUser<T>(): T | null {
  if (memUser) return memUser as T;
  try {
    const raw = safeGetItem(USER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as T;
    memUser = parsed;
    return parsed;
  } catch {
    return null;
  }
}

export function setCachedUser<T>(user: T): void {
  memUser = user;
  try {
    safeSetItem(USER_KEY, JSON.stringify(user));
  } catch {
    // ignore storage errors
  }
}
