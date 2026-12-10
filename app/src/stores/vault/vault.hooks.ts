import useSWR, { unstable_serialize, useSWRConfig } from "swr";
import type { ApiError } from "@stores/shared";
import useSWRMutation from "swr/mutation";
import { evictMedia } from "./mediaCache";
import { vaultKeys } from "./vault.keys";
import { vaultService } from "./vault.service";
import type {
  BulkTransferFilesInput,
  BulkTransferFoldersInput,
  CreateFolderInput,
  FileItem,
  FolderItem,
  FolderPermissionsResponse,
  FolderTreeNode,
  InternalUserItem,
  PutPermissionsInput,
  StorageStats,
  UpdateFolderInput,
  VaultContentsResponse,
  VaultScope,
} from "./vault.types";

export function useVaultContents(
  scope: VaultScope,
  folderId: string | null,
  search: string,
  uploadedBy?: string | null
) {
  return useSWR<VaultContentsResponse, ApiError>(
    vaultKeys.contents(scope, folderId, search, uploadedBy),
    () => vaultService.listContents(scope, folderId, search, uploadedBy),
    {
      keepPreviousData: true,
      refreshInterval: (latest) =>
        latest?.files.some((f) => f.thumbStatus === "pending") ? 1000 : 0,
    }
  );
}

export function useFolderTree(enabled = true) {
  return useSWR<FolderTreeNode[], ApiError>(
    enabled ? vaultKeys.tree() : null,
    () => vaultService.getFolderTree()
  );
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

export function useStorageStats() {
  return useSWR<StorageStats, ApiError>(vaultKeys.storage(), () =>
    vaultService.getStorageStats()
  );
}

export function useRevalidateVault() {
  const { mutate } = useSWRConfig();
  return () =>
    mutate(
      (key) =>
        Array.isArray(key) &&
        ((key[0] === "vault" &&
          (key[1] === "contents" || key[1] === "tree" || key[1] === "storage")) ||
          (key[0] === "admin" &&
            (key[1] === "duplicates" || key[1] === "insights" || key[1] === "trash")))
    );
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

type SwrCacheLike = ReturnType<typeof useSWRConfig>["cache"];

function evictCachedFolderFiles(cache: SwrCacheLike, folderIds: string[]): void {
  if (folderIds.length === 0) return;

  const deletedFolders = new Set<string>(folderIds);

  const treeData = cache.get(unstable_serialize(vaultKeys.tree()))?.data;
  if (Array.isArray(treeData)) {
    const nodes = treeData as FolderTreeNode[];
    let changed = true;
    while (changed) {
      changed = false;
      for (const node of nodes) {
        if (node.parentId && deletedFolders.has(node.parentId) && !deletedFolders.has(node.id)) {
          deletedFolders.add(node.id);
          changed = true;
        }
      }
    }
  }

  const fileIds = new Set<string>();
  for (const key of cache.keys()) {
    const data = cache.get(key)?.data;
    if (!data || typeof data !== "object" || !("files" in data)) continue;
    const contents = data as Partial<VaultContentsResponse>;
    if (!Array.isArray(contents.files)) continue;

    const folderMatches =
      Boolean(contents.currentFolder && deletedFolders.has(contents.currentFolder.id)) ||
      Boolean(contents.breadcrumbs?.some((b) => deletedFolders.has(b.id)));

    for (const file of contents.files) {
      if (folderMatches || (file.folderId && deletedFolders.has(file.folderId))) {
        fileIds.add(file.id);
      }
    }
  }

  if (fileIds.size > 0) {
    evictMedia(Array.from(fileIds));
  }
}

export function useDeleteFolderMutation() {
  const { cache } = useSWRConfig();
  const revalidate = useRevalidateVault();
  return useSWRMutation<void, ApiError, string, string>(
    "vault/delete-folder",
    async (_k, { arg }) => {
      await vaultService.deleteFolder(arg);
      evictCachedFolderFiles(cache, [arg]);
    },
    {
      onSuccess: () => {
        void revalidate();
      },
    }
  );
}

export function useBulkDeleteFoldersMutation() {
  const { cache } = useSWRConfig();
  const revalidate = useRevalidateVault();
  return useSWRMutation<{ count: number }, ApiError, string, string[]>(
    "vault/bulk-delete-folders",
    async (_k, { arg }) => {
      const res = await vaultService.bulkDeleteFolders(arg);
      evictCachedFolderFiles(cache, arg);
      return res;
    },
    {
      onSuccess: () => {
        void revalidate();
      },
    }
  );
}

export function useBulkMoveFoldersMutation() {
  const revalidate = useRevalidateVault();
  return useSWRMutation<{ count: number }, ApiError, string, BulkTransferFoldersInput>(
    "vault/bulk-move-folders",
    (_k, { arg }) => vaultService.bulkMoveFolders(arg),
    {
      onSuccess: () => {
        void revalidate();
      },
    }
  );
}

export function useBulkCopyFoldersMutation() {
  const revalidate = useRevalidateVault();
  return useSWRMutation<{ count: number }, ApiError, string, BulkTransferFoldersInput>(
    "vault/bulk-copy-folders",
    (_k, { arg }) => vaultService.bulkCopyFolders(arg),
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
      onSuccess: () => {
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
    async (_k, { arg }) => {
      const res = await vaultService.bulkDeleteFiles(arg);
      evictMedia(arg);
      return res;
    },
    {
      onSuccess: () => {
        void revalidate();
      },
    }
  );
}

export function useBulkMoveFilesMutation() {
  const revalidate = useRevalidateVault();
  return useSWRMutation<{ movedCount: number }, ApiError, string, BulkTransferFilesInput>(
    "vault/bulk-move-files",
    (_k, { arg }) => vaultService.bulkMoveFiles(arg),
    {
      onSuccess: () => {
        void revalidate();
      },
    }
  );
}

export function useBulkCopyFilesMutation() {
  const revalidate = useRevalidateVault();
  return useSWRMutation<FileItem[], ApiError, string, BulkTransferFilesInput>(
    "vault/bulk-copy-files",
    (_k, { arg }) => vaultService.bulkCopyFiles(arg),
    {
      onSuccess: () => {
        void revalidate();
      },
    }
  );
}

export function useRenameFileMutation() {
  const revalidate = useRevalidateVault();
  return useSWRMutation<FileItem, ApiError, string, { fileId: string; name: string }>(
    "vault/rename-file",
    (_k, { arg }) => vaultService.renameFile(arg.fileId, arg.name),
    {
      onSuccess: () => {
        void revalidate();
      },
    }
  );
}
