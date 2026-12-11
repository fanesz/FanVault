import useSWR, { useSWRConfig } from "swr";
import {
  type ApiError,
  AUTH_CHECKED_AT_KEY,
  clearAllPersistedCaches,
  clearSession,
  getCachedUser,
  hasAccessToken,
  setCachedUser,
  setTokens,
} from "@stores/shared";
import useSWRMutation from "swr/mutation";
import { authKeys } from "./auth.keys";
import { authService } from "./auth.service";
import type { LoginRequest, LoginResponse, User } from "./auth.types";

const AUTH_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours

function isAuthCacheFresh(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const raw = window.localStorage.getItem(AUTH_CHECKED_AT_KEY);
    const ts = raw ? Number(raw) : NaN;
    return Number.isFinite(ts) && Date.now() - ts < AUTH_TTL_MS;
  } catch {
    return false;
  }
}

function markAuthChecked(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(AUTH_CHECKED_AT_KEY, String(Date.now()));
  } catch {
    // Ignore storage errors
  }
}

export function useCurrentUser() {
  const shouldFetchUser = hasAccessToken();
  const cached = shouldFetchUser ? getCachedUser<User>() ?? undefined : undefined;
  const fresh = Boolean(cached && isAuthCacheFresh());

  const swr = useSWR<User, ApiError>(
    shouldFetchUser ? authKeys.me() : null,
    async () => {
      const user = await authService.getCurrentUser();
      setCachedUser(user);
      markAuthChecked();
      return user;
    },
    {
      fallbackData: cached,
      keepPreviousData: true,
      revalidateOnMount: !fresh,
      revalidateIfStale: false,
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      dedupingInterval: AUTH_TTL_MS,
    }
  );

  return {
    ...swr,
    user: shouldFetchUser ? swr.data ?? null : null,
  };
}

export function useLoginMutation() {
  const { cache, mutate } = useSWRConfig();

  return useSWRMutation<LoginResponse, ApiError, ReturnType<typeof authKeys.login>, LoginRequest>(
    authKeys.login(),
    (_key, { arg }) => authService.loginData(arg),
    {
      revalidate: false,
      onSuccess: (data) => {
        setTokens(data.accessToken, data.refreshToken);
        setCachedUser(data.user);
        markAuthChecked();
        // Clear any stale 401/unauthenticated SWR entries from before login
        for (const k of Array.from(cache.keys())) {
          if (!k.includes("\"auth\",\"me\"")) {
            cache.delete(k);
          }
        }
        void mutate(authKeys.me(), data.user, { revalidate: false });
      },
    }
  );
}

export function useLogoutMutation() {
  const { mutate } = useSWRConfig();

  const clearAuthCache = () => {
    clearSession();
    clearAllPersistedCaches();
    void mutate(authKeys.me(), undefined, { revalidate: false });
  };

  return useSWRMutation<null, ApiError, ReturnType<typeof authKeys.logout>, void>(
    authKeys.logout(),
    () => authService.logoutData(),
    {
      revalidate: false,
      onSuccess: clearAuthCache,
      onError: clearAuthCache,
    }
  );
}

export function useAuth() {
  const currentUser = useCurrentUser();
  const loginMutation = useLoginMutation();
  const logoutMutation = useLogoutMutation();

  return {
    user: currentUser.user,
    isAuthenticated: Boolean(currentUser.user && hasAccessToken()),
    isLoading: currentUser.isLoading,
    isValidating: currentUser.isValidating,
    isLoginLoading: loginMutation.isMutating,
    isLogoutLoading: logoutMutation.isMutating,
    error: currentUser.error,
    login: loginMutation.trigger,
    logout: logoutMutation.trigger,
    refreshUser: currentUser.mutate,
  };
}
