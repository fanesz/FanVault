import useSWR, { unstable_serialize, useSWRConfig } from "swr";
import { type ApiError, removePersistedCache } from "@stores/shared";
import { evictMedia } from "@stores/vault/mediaCache";
import { vaultKeys } from "@stores/vault/vault.keys";
import useSWRMutation from "swr/mutation";
import { adminService } from "./admin.service";
import type {
  AdminInsightsMode,
  AdminInsightsResponse,
  AdminUserItem,
  CreateUserRequest,
  CreateUserResponse,
  DuplicatesResponse,
  ResetPasswordResponse,
  TrashActionInput,
  TrashActionResult,
  TrashListResponse,
} from "./admin.types";

export const adminKeys = {
  users: () => ["admin", "users"] as const,
  trash: () => ["admin", "trash"] as const,
  duplicates: () => ["admin", "duplicates"] as const,
  insights: (mode: AdminInsightsMode, limit = 100) => ["admin", "insights", mode, limit] as const,
};

export function useAdminUsers() {
  return useSWR<AdminUserItem[], ApiError>(adminKeys.users(), () => adminService.listUsers());
}

export function useCreateUserMutation() {
  const { mutate } = useSWRConfig();
  return useSWRMutation<CreateUserResponse, ApiError, string, CreateUserRequest>(
    "admin/create-user",
    (_k, { arg }) => adminService.createUser(arg),
    {
      onSuccess: () => {
        removePersistedCache("fanvault.cache.users");
        void mutate(adminKeys.users());
        void mutate(vaultKeys.users());
      },
    }
  );
}

export function useResetPasswordMutation() {
  return useSWRMutation<
    ResetPasswordResponse,
    ApiError,
    string,
    { userId: string; password?: string }
  >("admin/reset-password", (_k, { arg }) => adminService.resetPassword(arg.userId, arg.password));
}

export function useDeleteUserMutation() {
  const { mutate } = useSWRConfig();
  return useSWRMutation<void, ApiError, string, string>(
    "admin/delete-user",
    (_k, { arg }) => adminService.deleteUser(arg),
    {
      onSuccess: () => {
        removePersistedCache("fanvault.cache.users");
        void mutate(adminKeys.users());
        void mutate(vaultKeys.users());
      },
    }
  );
}

export function useAdminTrash() {
  return useSWR<TrashListResponse, ApiError>(adminKeys.trash(), () => adminService.listTrash());
}

export function useRestoreTrashMutation() {
  const { mutate } = useSWRConfig();
  return useSWRMutation<TrashActionResult, ApiError, string, TrashActionInput>(
    "admin/trash-restore",
    (_k, { arg }) => adminService.restoreTrash(arg),
    {
      onSuccess: () => {
        removePersistedCache("fanvault.cache.storage");
        void mutate(adminKeys.trash());
        void mutate(
          (key) =>
            Array.isArray(key) &&
            ((key[0] === "vault" && key[1] !== "permissions") ||
              (key[0] === "admin" && (key[1] === "duplicates" || key[1] === "insights")))
        );
      },
    }
  );
}

export function usePurgeTrashMutation() {
  const { mutate, cache } = useSWRConfig();
  return useSWRMutation<TrashActionResult, ApiError, string, TrashActionInput>(
    "admin/trash-purge",
    async (_k, { arg }) => {
      const res = await adminService.purgeTrash(arg);
      const toEvict = new Set<string>(arg.fileIds);
      if (arg.folderIds.length > 0) {
        const deletedFolders = new Set(arg.folderIds);
        const trashData = cache.get(unstable_serialize(adminKeys.trash()))?.data as
          | TrashListResponse
          | undefined;
        if (trashData?.files) {
          for (const f of trashData.files) {
            if (f.folderId && deletedFolders.has(f.folderId)) {
              toEvict.add(f.id);
            }
          }
        }
      }
      if (toEvict.size > 0) {
        evictMedia(Array.from(toEvict));
      }
      return res;
    },
    {
      onSuccess: () => {
        removePersistedCache("fanvault.cache.storage");
        void mutate(adminKeys.trash());
        void mutate(vaultKeys.storage());
      },
    }
  );
}

export function useEmptyTrashMutation() {
  const { mutate, cache } = useSWRConfig();
  return useSWRMutation<TrashActionResult, ApiError, string, void>(
    "admin/trash-empty",
    async () => {
      const trashData = cache.get(unstable_serialize(adminKeys.trash()))?.data as
        | TrashListResponse
        | undefined;
      const trashedFileIds = trashData?.files?.map((f) => f.id) ?? [];
      const res = await adminService.emptyTrash();
      if (trashedFileIds.length > 0) {
        evictMedia(trashedFileIds);
      }
      return res;
    },
    {
      onSuccess: () => {
        removePersistedCache("fanvault.cache.storage");
        void mutate(adminKeys.trash());
        void mutate(vaultKeys.storage());
      },
    }
  );
}

export function useAdminDuplicates() {
  return useSWR<DuplicatesResponse, ApiError>(adminKeys.duplicates(), () =>
    adminService.getDuplicates()
  );
}

export function useAdminInsights(mode: AdminInsightsMode, limit = 100) {
  return useSWR<AdminInsightsResponse, ApiError>(
    adminKeys.insights(mode, limit),
    () => adminService.getFileInsights(mode, limit),
    {
      keepPreviousData: true,
    }
  );
}
