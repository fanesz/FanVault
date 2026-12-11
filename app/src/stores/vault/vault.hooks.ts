import { useEffect } from "react";
import useSWR, { unstable_serialize, useSWRConfig } from "swr";
import {
  type ApiError,
  readPersistedCache,
  removePersistedCache,
  writePersistedCache,
} from "@stores/shared";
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

const VAULT_CONTENTS_TTL_MS = 10 * 60 * 1000; // 10 minutes
const FOLDER_TREE_TTL_MS = 60 * 60 * 1000; // 1 hour
const USERS_CACHE_KEY = "fanvault.cache.users";
const USERS_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
const STORAGE_CACHE_KEY = "fanvault.cache.storage";
const STORAGE_CACHE_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours

/** Tracks serialized `vault/contents` keys that are currently mounted on-screen. */
const mountedVaultContentKeys = new Map<string, number>();

export function useVaultContents(
  scope: VaultScope,
  folderId: string | null,
  search: string,
  uploadedBy?: string | null
) {
  const swrKey = vaultKeys.contents(scope, folderId, search, uploadedBy);
  const serializedKey = unstable_serialize(swrKey);

  useEffect(() => {
    mountedVaultContentKeys.set(serializedKey, (mountedVaultContentKeys.get(serializedKey) ?? 0) + 1);
    return () => {
      const prev = mountedVaultContentKeys.get(serializedKey) ?? 0;
      if (prev <= 1) {
        mountedVaultContentKeys.delete(serializedKey);
      } else {
        mountedVaultContentKeys.set(serializedKey, prev - 1);
      }
    };
  }, [serializedKey]);

  return useSWR<VaultContentsResponse, ApiError>(
    swrKey,
    () => vaultService.listContents(scope, folderId, search, uploadedBy),
    {
      keepPreviousData: true,
      revalidateIfStale: false,
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      dedupingInterval: VAULT_CONTENTS_TTL_MS,
      refreshInterval: (latest) =>
        latest?.files.some((f) => f.thumbStatus === "pending") ? 1500 : 0,
    }
  );
}

export function useFolderTree(enabled = true) {
  return useSWR<FolderTreeNode[], ApiError>(
    enabled ? vaultKeys.tree() : null,
    () => vaultService.getFolderTree(),
    {
      revalidateIfStale: false,
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      dedupingInterval: FOLDER_TREE_TTL_MS,
    }
  );
}

export function useInternalUsers(enabled = true) {
  const persisted = readPersistedCache<InternalUserItem[]>(USERS_CACHE_KEY, USERS_CACHE_TTL_MS);

  return useSWR<InternalUserItem[], ApiError>(
    enabled ? vaultKeys.users() : null,
    async () => {
      const users = await vaultService.listInternalUsers();
      writePersistedCache(USERS_CACHE_KEY, users);
      return users;
    },
    {
      fallbackData: persisted?.data,
      revalidateOnMount: enabled ? !persisted?.fresh : false,
      revalidateIfStale: false,
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      dedupingInterval: USERS_CACHE_TTL_MS,
    }
  );
}

export function useFolderPermissions(folderId: string | null) {
  return useSWR<FolderPermissionsResponse, ApiError>(
    folderId ? vaultKeys.permissions(folderId) : null,
    () => vaultService.getFolderPermissions(folderId!),
    {
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
    }
  );
}

export function useStorageStats() {
  const persisted = readPersistedCache<StorageStats>(STORAGE_CACHE_KEY, STORAGE_CACHE_TTL_MS);

  return useSWR<StorageStats, ApiError>(
    vaultKeys.storage(),
    async () => {
      const stats = await vaultService.getStorageStats();
      writePersistedCache(STORAGE_CACHE_KEY, stats);
      return stats;
    },
    {
      fallbackData: persisted?.data,
      revalidateOnMount: !persisted?.fresh,
      revalidateIfStale: false,
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      dedupingInterval: STORAGE_CACHE_TTL_MS,
    }
  );
}

export function useRevalidateVault() {
  const { cache, mutate } = useSWRConfig();
  return () => {
    removePersistedCache(STORAGE_CACHE_KEY);

    // Evict unmounted cached vault/contents entries so they lazily fetch fresh on next visit
    // instead of firing background fetches while off-screen or serving stale data later.
    for (const k of Array.from(cache.keys())) {
      if (k.includes("\"vault\",\"contents\"") && !mountedVaultContentKeys.has(k)) {
        cache.delete(k);
      }
    }

    return mutate(
      (key) => {
        if (!Array.isArray(key)) return false;
        if (key[0] === "vault" && key[1] === "contents") {
          return mountedVaultContentKeys.has(unstable_serialize(key));
        }
        if (key[0] === "vault" && (key[1] === "tree" || key[1] === "storage")) {
          return true;
        }
        if (
          key[0] === "admin" &&
          (key[1] === "duplicates" || key[1] === "insights" || key[1] === "trash")
        ) {
          return true;
        }
        return false;
      }
    );
  };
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
