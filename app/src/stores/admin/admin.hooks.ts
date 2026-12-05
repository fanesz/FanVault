import useSWR, { useSWRConfig } from "swr";
import type { ApiError } from "@stores/shared";
import useSWRMutation from "swr/mutation";
import { adminService } from "./admin.service";
import type { AdminUserItem, CreateUserRequest, CreateUserResponse, ResetPasswordResponse } from "./admin.types";

export const adminKeys = {
  users: () => ["admin", "users"] as const,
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
