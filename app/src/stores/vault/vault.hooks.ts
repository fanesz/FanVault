import useSWR, { useSWRConfig } from "swr";
import type { ApiError } from "@stores/shared";
import useSWRMutation from "swr/mutation";
import { vaultKeys } from "./vault.keys";
import { vaultService } from "./vault.service";
import type {
  CreateFolderInput,
  FolderItem,
  FolderPermissionsResponse,
  InternalUserItem,
  PutPermissionsInput,
  UpdateFolderInput,
  VaultContentsResponse,
  VaultScope,
} from "./vault.types";

export function useVaultContents(scope: VaultScope, folderId: string | null, search: string) {
  const swr = useSWR<VaultContentsResponse, ApiError>(
    vaultKeys.contents(scope, folderId, search),
    () => vaultService.listContents(scope, folderId, search),
    {
      keepPreviousData: true,
      // Poll briefly if any file still has pending thumbnails
      refreshInterval: (latest) =>
        latest?.files.some((f) => f.thumbStatus === "pending") ? 2200 : 0,
    }
  );

  return swr;
}

export function useInternalUsers() {
  return useSWR<InternalUserItem[], ApiError>(vaultKeys.users(), () =>
    vaultService.listInternalUsers()
  );
}

export function useFolderPermissions(folderId: string | null) {
  return useSWR<FolderPermissionsResponse, ApiError>(
    folderId ? vaultKeys.permissions(folderId) : null,
    () => vaultService.getFolderPermissions(folderId!)
  );
}

export function useRevalidateVault() {
  const { mutate } = useSWRConfig();
  return () =>
    mutate((key) => Array.isArray(key) && key[0] === "vault" && key[1] === "contents");
}

export function useCreateFolderMutation() {
  const revalidate = useRevalidateVault();
  return useSWRMutation<FolderItem, ApiError, string, CreateFolderInput>(
    "vault/create-folder",
    (_k, { arg }) => vaultService.createFolder(arg),
    {
      onSuccess: () => {
        void revalidate();
      },
    }
  );
}

export function useUpdateFolderMutation() {
  const revalidate = useRevalidateVault();
  return useSWRMutation<FolderItem, ApiError, string, UpdateFolderInput>(
    "vault/update-folder",
    (_k, { arg }) => vaultService.updateFolder(arg),
    {
      onSuccess: () => {
        void revalidate();
      },
    }
  );
}

export function useDeleteFolderMutation() {
  const revalidate = useRevalidateVault();
  return useSWRMutation<void, ApiError, string, string>(
    "vault/delete-folder",
    (_k, { arg }) => vaultService.deleteFolder(arg),
    {
      onSuccess: () => {
        void revalidate();
      },
    }
  );
}

export function usePutFolderPermissionsMutation() {
  const { mutate } = useSWRConfig();
  const revalidate = useRevalidateVault();
  return useSWRMutation<FolderPermissionsResponse, ApiError, string, PutPermissionsInput>(
    "vault/put-permissions",
    (_k, { arg }) => vaultService.putFolderPermissions(arg),
    {
      onSuccess: (_data, _key, _config) => {
        void mutate((k) => Array.isArray(k) && k[0] === "vault" && k[1] === "permissions");
        void revalidate();
      },
    }
  );
}

export function useBulkDeleteFilesMutation() {
  const revalidate = useRevalidateVault();
  return useSWRMutation<{ deletedCount: number }, ApiError, string, string[]>(
    "vault/bulk-delete",
    (_k, { arg }) => vaultService.bulkDeleteFiles(arg),
    {
      onSuccess: () => {
        void revalidate();
      },
    }
  );
}
