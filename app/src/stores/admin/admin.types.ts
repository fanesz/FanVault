import type { FolderAccessMode, ItemVisibility, MediaKind, ThumbStatus } from "@stores/vault/vault.types";

export interface AdminUserItem {
  id: string;
  username: string;
  displayName: string;
  role: "admin" | "user";
  isActive: number;
  createdAt: number;
}

export interface CreateUserRequest {
  username: string;
  displayName: string;
  password?: string;
  role?: "admin" | "user";
}

export interface CreateUserResponse {
  user: AdminUserItem;
  generatedPassword: string;
}

export interface ResetPasswordResponse {
  id: string;
  generatedPassword: string;
}

export interface TrashedFileItem {
  id: string;
  folderId: string | null;
  ownerId: string;
  name: string;
  mimeType: string;
  mediaKind: MediaKind;
  visibility: ItemVisibility;
  sizeBytes: number;
  thumbStatus: ThumbStatus;
  thumbhash: string | null;
  deletedAt: number;
  deletedBy: string | null;
  deletedByName: string | null;
  expiresAt: number;
}

export interface TrashedFolderItem {
  id: string;
  parentId: string | null;
  ownerId: string;
  name: string;
  accessMode: FolderAccessMode;
  itemCount: number;
  totalSizeBytes: number;
  deletedAt: number;
  deletedBy: string | null;
  deletedByName: string | null;
  expiresAt: number;
}

export interface TrashListResponse {
  folders: TrashedFolderItem[];
  files: TrashedFileItem[];
  totalBytes: number;
  retentionDays: number;
}

export interface TrashActionInput {
  fileIds: string[];
  folderIds: string[];
}

export interface TrashActionResult {
  filesAffected: number;
  foldersAffected: number;
}

export type AdminInsightsMode = "stale" | "largest";

export interface AdminFileInsight {
  id: string;
  folderId: string | null;
  folderName: string | null;
  ownerId: string;
  ownerName: string;
  name: string;
  mimeType: string;
  mediaKind: MediaKind;
  visibility: ItemVisibility;
  sizeBytes: number;
  sha256: string;
  thumbStatus: ThumbStatus;
  thumbhash: string | null;
  width: number | null;
  height: number | null;
  createdAt: number;
  updatedAt: number;
  lastSeenAt: number | null;
}

export interface DuplicateGroup {
  sha256: string;
  sizeBytes: number;
  wastedBytes: number;
  count: number;
  files: AdminFileInsight[];
}

export interface DuplicatesResponse {
  groups: DuplicateGroup[];
  totalGroups: number;
  totalDuplicateFiles: number;
  totalWastedBytes: number;
}

export interface AdminInsightsResponse {
  mode: AdminInsightsMode;
  files: AdminFileInsight[];
  totalBytes: number;
}
