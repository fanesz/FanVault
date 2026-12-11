export type VaultScope = "all" | "public" | "private" | "shared" | "others";
export type FolderAccessMode = "inherit" | "private" | "public_read" | "public_write";
export type ItemVisibility = "private" | "public";
export type MediaKind = "image" | "video" | "document" | "other";
export type ThumbStatus = "none" | "pending" | "ready" | "failed";

export interface InternalUserItem {
  id: string;
  username: string;
  displayName: string;
  role: "admin" | "user";
}

export interface BreadcrumbItem {
  id: string;
  name: string;
}

export interface FolderItem {
  id: string;
  parentId: string | null;
  ownerId: string;
  ownerName: string;
  name: string;
  accessMode: FolderAccessMode;
  effectiveMode: Exclude<FolderAccessMode, "inherit">;
  canWrite: boolean;
  canManage: boolean;
  itemCount: number;
  sharedCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface FileItem {
  id: string;
  folderId: string | null;
  ownerId: string;
  ownerName?: string;
  name: string;
  mimeType: string;
  mediaKind: MediaKind;
  visibility: ItemVisibility;
  sizeBytes: number;
  thumbStatus: ThumbStatus;
  thumbhash: string | null;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  takenAt: number | null;
  gpsLat: number | null;
  gpsLon: number | null;
  lastSeenAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface VaultContentsResponse {
  currentFolder: FolderItem | null;
  breadcrumbs: BreadcrumbItem[];
  folders: FolderItem[];
  files: FileItem[];
  canUploadHere: boolean;
}

export interface FolderTreeNode {
  id: string;
  parentId: string | null;
  ownerId: string;
  name: string;
  accessMode: FolderAccessMode;
  effectiveMode: Exclude<FolderAccessMode, "inherit">;
  canWrite: boolean;
}

export interface CreateFolderInput {
  name: string;
  parentId?: string | null;
  accessMode?: FolderAccessMode;
}

export interface UpdateFolderInput {
  id: string;
  name?: string;
  accessMode?: FolderAccessMode;
}

export interface FolderPermissionEntry {
  userId: string;
  username: string;
  displayName: string;
  permission: "read" | "write";
}

export interface FolderPermissionsResponse {
  folderId: string;
  accessMode: FolderAccessMode;
  effectiveMode: Exclude<FolderAccessMode, "inherit">;
  permissions: FolderPermissionEntry[];
}

export interface PutPermissionsInput {
  folderId: string;
  accessMode?: FolderAccessMode;
  permissions: Array<{ userId: string; permission: "read" | "write" }>;
}

export interface InitUploadResponse {
  uploadId: string;
  chunkSize: number;
  totalChunks: number;
}

export interface BulkTransferFilesInput {
  fileIds: string[];
  targetFolderId: string | null;
  targetVisibility?: ItemVisibility;
}

export interface BulkTransferFoldersInput {
  folderIds: string[];
  targetParentId: string | null;
  targetVisibility?: ItemVisibility;
}

export interface StorageStats {
  totalBytes: number;
  totalFiles: number;
  totalFolders: number;
  imagesBytes: number;
  imagesCount: number;
  videosBytes: number;
  videosCount: number;
  documentsBytes: number;
  documentsCount: number;
  otherBytes: number;
  otherCount: number;
  trashBytes: number;
  trashCount: number;
  diskTotalBytes?: number;
  diskFreeBytes?: number;
  diskUsedBytes?: number;
}

export interface FolderKindBreakdown {
  kind: MediaKind;
  count: number;
  bytes: number;
}

export interface FolderExtBreakdown {
  ext: string;
  count: number;
  bytes: number;
}

export interface FolderStats {
  folderId: string;
  totalBytes: number;
  totalFiles: number;
  totalSubfolders: number;
  byKind: FolderKindBreakdown[];
  byExtension: FolderExtBreakdown[];
}

export interface MediaAudioTrack {
  index: number;
  codec: string;
  language: string | null;
  title: string | null;
  channels: number | null;
  isDefault: boolean;
}

export interface MediaSubtitleTrack {
  index: number;
  codec: string;
  language: string | null;
  title: string | null;
  isDefault: boolean;
  isForced: boolean;
  textBased: boolean;
}

export interface MediaTracksResponse {
  videoCodec: string | null;
  videoPixFmt: string | null;
  audio: MediaAudioTrack[];
  subtitles: MediaSubtitleTrack[];
}
