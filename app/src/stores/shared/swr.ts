import type { SWRConfiguration } from "swr";
import { ApiError } from "./apiError";

const nonRetryableStatuses = new Set([401, 403, 404]);

export const swrConfig: SWRConfiguration = {
  suspense: false,
  dedupingInterval: 2000,
  revalidateOnFocus: true,
  revalidateOnReconnect: true,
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
