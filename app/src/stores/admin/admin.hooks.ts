import useSWR, { useSWRConfig } from "swr";
import type { ApiError } from "@stores/shared";
import { vaultKeys } from "@stores/vault/vault.keys";
import useSWRMutation from "swr/mutation";
import { adminService } from "./admin.service";
import type {
  AdminUserItem,
  CreateUserRequest,
  CreateUserResponse,
  ResetPasswordResponse,
  TrashActionInput,
  TrashActionResult,
  TrashListResponse,
} from "./admin.types";

export const adminKeys = {
  users: () => ["admin", "users"] as const,
  trash: () => ["admin", "trash"] as const,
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
        void mutate(adminKeys.users());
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
        void mutate(adminKeys.users());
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
        void mutate(adminKeys.trash());
        void mutate(
          (key) => Array.isArray(key) && key[0] === "vault" && key[1] !== "permissions"
        );
      },
    }
  );
}

export function usePurgeTrashMutation() {
  const { mutate } = useSWRConfig();
  return useSWRMutation<TrashActionResult, ApiError, string, TrashActionInput>(
    "admin/trash-purge",
    (_k, { arg }) => adminService.purgeTrash(arg),
    {
      onSuccess: () => {
        void mutate(adminKeys.trash());
        void mutate(vaultKeys.storage());
      },
    }
  );
}

export function useEmptyTrashMutation() {
  const { mutate } = useSWRConfig();
  return useSWRMutation<TrashActionResult, ApiError, string, void>(
    "admin/trash-empty",
    () => adminService.emptyTrash(),
    {
      onSuccess: () => {
        void mutate(adminKeys.trash());
        void mutate(vaultKeys.storage());
      },
    }
  );
}
