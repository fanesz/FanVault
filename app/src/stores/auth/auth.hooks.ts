import useSWR, { useSWRConfig } from "swr";
import {
  type ApiError,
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

export function useCurrentUser() {
  const shouldFetchUser = hasAccessToken();
  const cached = shouldFetchUser ? getCachedUser<User>() ?? undefined : undefined;

  const swr = useSWR<User, ApiError>(
    shouldFetchUser ? authKeys.me() : null,
    async () => {
      const user = await authService.getCurrentUser();
      setCachedUser(user);
      return user;
    },
    {
      fallbackData: cached,
      keepPreviousData: true,
    }
  );

  return {
    ...swr,
    user: shouldFetchUser ? swr.data ?? null : null,
  };
}

export function useLoginMutation() {
  const { mutate } = useSWRConfig();

  return useSWRMutation<LoginResponse, ApiError, ReturnType<typeof authKeys.login>, LoginRequest>(
    authKeys.login(),
    (_key, { arg }) => authService.loginData(arg),
    {
      revalidate: false,
      onSuccess: (data) => {
        setTokens(data.accessToken, data.refreshToken);
        setCachedUser(data.user);
        void mutate(authKeys.me(), data.user, { revalidate: false });
      },
    }
  );
}

export function useLogoutMutation() {
  const { mutate } = useSWRConfig();

  const clearAuthCache = () => {
    clearSession();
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
