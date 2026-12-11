import type { APIResponse } from "@types";
import { apiClient, ApiError } from "@stores/shared";
import API from "@stores/shared/api";
import { evictMedia } from "./mediaCache";
import type {
  BulkTransferFilesInput,
  BulkTransferFoldersInput,
  CreateFolderInput,
  FileItem,
  FolderItem,
  FolderPermissionsResponse,
  FolderStats,
  FolderTreeNode,
  InitUploadResponse,
  InternalUserItem,
  ItemVisibility,
  MediaTracksResponse,
  PutPermissionsInput,
  StorageStats,
  UpdateFolderInput,
  VaultContentsResponse,
  VaultScope,
} from "./vault.types";

const DESKTOP_DIRECT_UPLOAD_THRESHOLD = 16 * 1024 * 1024; // 16 MB
const MOBILE_DIRECT_UPLOAD_THRESHOLD = 4 * 1024 * 1024; // 4 MB
const MOBILE_CHUNK_SIZE = 4 * 1024 * 1024; // 4 MB

/**
 * True on Android/iOS user agents or small touch devices. Mobile WebViews have tight renderer
 * memory budgets, so uploads use smaller chunks with no parallelism.
 */
export function isMobileUploadProfile(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  if (/Android|iPhone|iPad|iPod/i.test(ua)) return true;
  const isTouch = (navigator.maxTouchPoints ?? 0) > 0;
  const narrow = typeof window !== "undefined" && window.innerWidth < 768;
  return isTouch && narrow;
}

function unwrap<T>(res: APIResponse<T>, fallback: string): T {
  if (res.data === null || res.data === undefined) {
    throw new ApiError(res.message || fallback, { errors: res.errors, response: res });
  }
  return res.data;
}

async function withRetry<T>(fn: () => Promise<T>, maxAttempts = 3): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const status = err instanceof ApiError ? err.status : undefined;
      // Do not retry 4xx client errors (except 408/429)
      if (status && status >= 400 && status < 500 && status !== 408 && status !== 429) {
        throw err;
      }
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 350 * attempt * attempt));
      }
    }
  }
  throw lastError;
}

class VaultService {
  private api = new API();

  async listContents(
    scope: VaultScope,
    folderId: string | null,
    q: string,
    uploadedBy?: string | null
  ): Promise<VaultContentsResponse> {
    const params: Record<string, string> = { scope };
    if (folderId) params.parent_id = folderId;
    if (q.trim()) params.q = q.trim();
    if (uploadedBy && uploadedBy.trim()) params.uploaded_by = uploadedBy.trim();
    return unwrap(
      await this.api.GET<VaultContentsResponse>("/v1/folders", { params }),
      "Gagal memuat isi folder"
    );
  }

  async getFolderTree(): Promise<FolderTreeNode[]> {
    return unwrap(
      await this.api.GET<FolderTreeNode[]>("/v1/folders/tree"),
      "Gagal memuat struktur folder"
    );
  }

  async createFolder(input: CreateFolderInput): Promise<FolderItem> {
    return unwrap(
      await this.api.POST<FolderItem>("/v1/folders", input),
      "Gagal membuat folder"
    );
  }

  async updateFolder(input: UpdateFolderInput): Promise<FolderItem> {
    const { id, ...body } = input;
    return unwrap(
      await this.api.PATCH<FolderItem>(`/v1/folders/${id}`, body),
      "Gagal memperbarui folder"
    );
  }

  async deleteFolder(folderId: string): Promise<void> {
    await this.api.DELETE<null>(`/v1/folders/${folderId}`);
  }

  async getFolderStats(folderId: string): Promise<FolderStats> {
    return unwrap(
      await this.api.GET<FolderStats>(`/v1/folders/${folderId}/stats`),
      "Gagal memuat info detail folder"
    );
  }

  async bulkDeleteFolders(folderIds: string[]): Promise<{ count: number }> {
    return unwrap(
      await this.api.POST<{ count: number }>("/v1/folders/bulk-delete", { folderIds }),
      "Gagal menghapus folder"
    );
  }

  async bulkMoveFolders(input: BulkTransferFoldersInput): Promise<{ count: number }> {
    return unwrap(
      await this.api.POST<{ count: number }>("/v1/folders/bulk-move", input),
      "Gagal memindahkan folder"
    );
  }

  async bulkCopyFolders(input: BulkTransferFoldersInput): Promise<{ count: number }> {
    return unwrap(
      await this.api.POST<{ count: number }>("/v1/folders/bulk-copy", input),
      "Gagal menyalin folder"
    );
  }

  async listInternalUsers(): Promise<InternalUserItem[]> {
    return unwrap(
      await this.api.GET<InternalUserItem[]>("/v1/users"),
      "Gagal memuat daftar pengguna"
    );
  }

  async getFolderPermissions(folderId: string): Promise<FolderPermissionsResponse> {
    return unwrap(
      await this.api.GET<FolderPermissionsResponse>(`/v1/folders/${folderId}/permissions`),
      "Gagal memuat hak akses folder"
    );
  }

  async putFolderPermissions(input: PutPermissionsInput): Promise<FolderPermissionsResponse> {
    return unwrap(
      await this.api.PUT<FolderPermissionsResponse>(`/v1/folders/${input.folderId}/permissions`, {
        accessMode: input.accessMode,
        permissions: input.permissions,
      }),
      "Gagal menyimpan hak akses"
    );
  }

  async deleteFile(fileId: string): Promise<void> {
    await this.api.DELETE<null>(`/v1/files/${fileId}`);
    evictMedia([fileId]);
  }

  async bulkDeleteFiles(fileIds: string[]): Promise<{ deletedCount: number }> {
    return unwrap(
      await this.api.POST<{ deletedCount: number }>("/v1/files/bulk-delete", { fileIds }),
      "Gagal menghapus file"
    );
  }

  async bulkMoveFiles(input: BulkTransferFilesInput): Promise<{ movedCount: number }> {
    return unwrap(
      await this.api.POST<{ movedCount: number }>("/v1/files/bulk-move", input),
      "Gagal memindahkan file"
    );
  }

  async bulkCopyFiles(input: BulkTransferFilesInput): Promise<FileItem[]> {
    return unwrap(
      await this.api.POST<FileItem[]>("/v1/files/bulk-copy", input),
      "Gagal menyalin file"
    );
  }

  async renameFile(fileId: string, name: string): Promise<FileItem> {
    return unwrap(
      await this.api.PATCH<FileItem>(`/v1/files/${fileId}`, { name }),
      "Gagal mengganti nama file"
    );
  }

  async markFileSeen(fileId: string): Promise<{ lastSeenAt: number }> {
    return unwrap(
      await this.api.POST<{ lastSeenAt: number }>(`/v1/files/${fileId}/seen`, {}),
      "Gagal mencatat waktu dilihat"
    );
  }

  async getMediaTracks(fileId: string): Promise<MediaTracksResponse> {
    return unwrap(
      await this.api.GET<MediaTracksResponse>(`/v1/files/${fileId}/tracks`),
      "Gagal memuat daftar track video"
    );
  }

  async fetchSubtitleVtt(fileId: string, streamIndex: number): Promise<string> {
    const res = await apiClient.get<string>(`/v1/files/${fileId}/subtitles/${streamIndex}`, {
      responseType: "text",
      timeout: 30_000,
    });
    return typeof res.data === "string" ? res.data : String(res.data ?? "");
  }

  async getStorageStats(): Promise<StorageStats> {
    return unwrap(
      await this.api.GET<StorageStats>("/v1/system/storage"),
      "Gagal memuat statistik penyimpanan"
    );
  }

  async downloadBulkZipBlob(fileIds: string[], archiveName?: string): Promise<Blob> {
    const response = await apiClient.post<Blob>(
      "/v1/files/bulk-download",
      {
        file_ids: fileIds,
        archive_name: archiveName,
      },
      {
        responseType: "blob",
      }
    );
    return response.data;
  }

  async uploadFileSmart(
    file: File,
    folderId: string | null,
    visibility: ItemVisibility,
    onProgress: (percent: number) => void
  ): Promise<FileItem> {
    const mobile = isMobileUploadProfile();
    const directThreshold = mobile ? MOBILE_DIRECT_UPLOAD_THRESHOLD : DESKTOP_DIRECT_UPLOAD_THRESHOLD;
    if (file.size < directThreshold) {
      return withRetry(async () => {
        const form = new FormData();
        if (folderId) {
          form.append("folder_id", folderId);
        }
        form.append("visibility", folderId ? "private" : visibility);
        if (file.lastModified > 0) {
          form.append("last_modified", String(file.lastModified));
        }
        form.append("file", file);

        const response = await apiClient.post<APIResponse<FileItem[]>>("/v1/files/upload", form, {
          timeout: 120_000,
          onUploadProgress: (evt) => {
            if (evt.total && evt.total > 0) {
              onProgress(Math.min(99, Math.round((evt.loaded / evt.total) * 100)));
            }
          },
        });

        const items = unwrap(response.data, "Gagal mengunggah file");
        onProgress(100);
        return items[0];
      });
    }

    // Chunked upload for files above the direct threshold (16 MB desktop / 4 MB mobile) (Cloudflare Tunnel safe + max LAN speed)
    const init = await withRetry(async () =>
      unwrap(
        await this.api.POST<InitUploadResponse>("/v1/uploads/init", {
          folderId,
          visibility: folderId ? "private" : visibility,
          filename: file.name,
          mimeType: file.type || "application/octet-stream",
          totalSize: file.size,
          clientModifiedAt: file.lastModified > 0 ? file.lastModified : undefined,
          chunkSize: mobile ? MOBILE_CHUNK_SIZE : undefined,
        }),
        "Gagal memulai unggahan"
      )
    );

    const chunkSize = init.chunkSize;
    const totalChunks = init.totalChunks;
    const chunkProgress = new Array<number>(totalChunks).fill(0);
    let nextChunk = 0;

    const reportTotal = () => {
      const uploadedBytes = chunkProgress.reduce((acc, v) => acc + v, 0);
      const pct = Math.min(99, Math.round((uploadedBytes / Math.max(1, file.size)) * 100));
      onProgress(pct);
    };

    const workerCount = Math.min(mobile ? 1 : 3, totalChunks);
    const workers = Array.from({ length: workerCount }, async () => {
      while (true) {
        const index = nextChunk++;
        if (index >= totalChunks) break;

        const start = index * chunkSize;
        const end = Math.min(file.size, start + chunkSize);
        const slice = file.slice(start, end);

        await withRetry(async () => {
          await apiClient.put(`/v1/uploads/${init.uploadId}/chunks/${index}`, slice, {
            timeout: 90_000,
            headers: {
              "Content-Type": "application/octet-stream",
            },
            onUploadProgress: (evt) => {
              chunkProgress[index] = evt.loaded;
              reportTotal();
            },
          });
        });
        chunkProgress[index] = end - start;
        reportTotal();
      }
    });

    await Promise.all(workers);

    const completed = await withRetry(async () =>
      unwrap(
        await this.api.POST<FileItem>(`/v1/uploads/${init.uploadId}/complete`, {}),
        "Gagal menyelesaikan unggahan"
      )
    );
    onProgress(100);
    return completed;
  }
}

export const vaultService = new VaultService();
