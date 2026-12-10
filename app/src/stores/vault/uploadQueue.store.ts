import { create } from "zustand";
import { getApiErrorMessage } from "@stores/shared";
import { seedFromUploadedFile } from "./mediaCache";
import { isMobileUploadProfile, vaultService } from "./vault.service";
import type { ItemVisibility, MediaKind } from "./vault.types";

const MAX_INLINE_PREVIEW_BYTES = 12 * 1024 * 1024; // 12 MB

const IMAGE_EXTENSIONS = new Set([
  ".jpg",
  ".jpeg",
  ".png",
  ".webp",
  ".gif",
  ".avif",
  ".bmp",
  ".svg",
  ".heic",
  ".heif",
  ".tif",
  ".tiff",
  ".dng",
]);

const VIDEO_EXTENSIONS = new Set([
  ".mp4",
  ".mov",
  ".m4v",
  ".webm",
  ".mkv",
  ".avi",
  ".3gp",
  ".wmv",
  ".flv",
  ".mts",
  ".m2ts",
]);

const DOCUMENT_EXTENSIONS = new Set([
  ".pdf",
  ".doc",
  ".docx",
  ".xls",
  ".xlsx",
  ".ppt",
  ".pptx",
  ".txt",
  ".md",
  ".csv",
  ".rtf",
  ".odt",
  ".ods",
  ".odp",
]);

function classifyUploadMediaKind(file: File): MediaKind {
  const mime = (file.type || "").split(";")[0].trim().toLowerCase();
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("video/")) return "video";
  if (
    mime === "application/pdf" ||
    mime.startsWith("text/") ||
    mime.includes("word") ||
    mime.includes("excel") ||
    mime.includes("spreadsheet") ||
    mime.includes("powerpoint") ||
    mime.includes("presentation") ||
    mime.includes("opendocument") ||
    mime === "application/rtf"
  ) {
    return "document";
  }

  const lowerName = file.name.trim().toLowerCase();
  const dotIdx = lowerName.lastIndexOf(".");
  if (dotIdx > 0 && dotIdx < lowerName.length - 1) {
    const ext = lowerName.slice(dotIdx);
    if (IMAGE_EXTENSIONS.has(ext)) return "image";
    if (VIDEO_EXTENSIONS.has(ext)) return "video";
    if (DOCUMENT_EXTENSIONS.has(ext)) return "document";
  }

  return "other";
}

function createTaskPreviewUrl(file: File, mediaKind: MediaKind): string | undefined {
  if (
    mediaKind !== "image" ||
    file.size <= 0 ||
    file.size > MAX_INLINE_PREVIEW_BYTES ||
    typeof URL === "undefined" ||
    typeof URL.createObjectURL !== "function"
  ) {
    return undefined;
  }
  try {
    return URL.createObjectURL(file);
  } catch {
    return undefined;
  }
}

function revokePreviewUrl(url?: string): void {
  if (!url || typeof URL === "undefined" || typeof URL.revokeObjectURL !== "function") {
    return;
  }
  try {
    URL.revokeObjectURL(url);
  } catch {
    // Ignore already-revoked object URLs
  }
}

export interface UploadTaskItem {
  id: string;
  file: File;
  folderId: string | null;
  visibility: ItemVisibility;
  name: string;
  size: number;
  mediaKind: MediaKind;
  previewUrl?: string;
  progress: number;
  status: "queued" | "uploading" | "done" | "error";
  error?: string;
}

interface UploadQueueState {
  tasks: UploadTaskItem[];
  isExpanded: boolean;
  setExpanded: (expanded: boolean) => void;
  enqueueFiles: (
    files: File[],
    folderId: string | null,
    visibility: ItemVisibility,
    onAnyFinished?: () => void
  ) => Promise<void>;
  retryFailed: (onAnyFinished?: () => void) => Promise<void>;
  clearCompleted: () => void;
}

let uidCounter = 0;

async function processTasks(
  targetTasks: UploadTaskItem[],
  set: (fn: (state: UploadQueueState) => Partial<UploadQueueState>) => void,
  get: () => UploadQueueState,
  onAnyFinished?: () => void
) {
  if (targetTasks.length === 0) return;

  let cursor = 0;
  // Mobile WebViews: one file at a time to avoid renderer OOM crashes on video uploads
  const concurrency = Math.min(isMobileUploadProfile() ? 1 : 3, targetTasks.length);

  const runWorker = async () => {
    while (true) {
      const idx = cursor++;
      if (idx >= targetTasks.length) break;

      const task = targetTasks[idx];

      set((state) => ({
        tasks: state.tasks.map((t) =>
          t.id === task.id
            ? { ...t, status: "uploading", progress: 2, error: undefined }
            : t
        ),
      }));

      try {
        const uploaded = await vaultService.uploadFileSmart(
          task.file,
          task.folderId,
          task.visibility,
          (percent) => {
            set((state) => ({
              tasks: state.tasks.map((t) => (t.id === task.id ? { ...t, progress: percent } : t)),
            }));
          }
        );

        if (uploaded?.id) {
          seedFromUploadedFile(uploaded.id, task.file);
        }

        const finishedPreviewUrl = get().tasks.find((t) => t.id === task.id)?.previewUrl;
        set((state) => ({
          tasks: state.tasks.map((t) =>
            t.id === task.id ? { ...t, status: "done", progress: 100 } : t
          ),
        }));
        if (finishedPreviewUrl) {
          window.setTimeout(() => {
            const currentTask = get().tasks.find((t) => t.id === task.id);
            if (currentTask && currentTask.previewUrl === finishedPreviewUrl) {
              set((state) => ({
                tasks: state.tasks.map((t) =>
                  t.id === task.id && t.previewUrl === finishedPreviewUrl
                    ? { ...t, previewUrl: undefined }
                    : t
                ),
              }));
              revokePreviewUrl(finishedPreviewUrl);
            }
          }, 600);
        }
        onAnyFinished?.();
      } catch (err) {
        set((state) => ({
          tasks: state.tasks.map((t) =>
            t.id === task.id
              ? {
                ...t,
                status: "error",
                error: getApiErrorMessage(err, "Gagal mengunggah"),
              }
              : t
          ),
        }));
      }
    }
  };

  await Promise.all(Array.from({ length: concurrency }, runWorker));

  const hasErrors = get().tasks.some((t) => t.status === "error");
  const stillActive = get().tasks.some(
    (t) => t.status === "queued" || t.status === "uploading"
  );
  if (!hasErrors && !stillActive) {
    window.setTimeout(() => {
      const current = get().tasks;
      if (current.length > 0 && current.every((t) => t.status === "done")) {
        for (const t of current) {
          revokePreviewUrl(t.previewUrl);
        }
        set(() => ({ tasks: [], isExpanded: false }));
      }
    }, 2600);
  }
}

export const useUploadQueueStore = create<UploadQueueState>((set, get) => ({
  tasks: [],
  isExpanded: false,

  setExpanded: (isExpanded) => set({ isExpanded }),

  clearCompleted: () =>
    set((state) => {
      const remaining: UploadTaskItem[] = [];
      for (const task of state.tasks) {
        if (task.status === "queued" || task.status === "uploading") {
          remaining.push(task);
        } else {
          revokePreviewUrl(task.previewUrl);
        }
      }
      return {
        tasks: remaining,
        isExpanded: false,
      };
    }),

  enqueueFiles: async (files, folderId, visibility, onAnyFinished) => {
    if (files.length === 0) return;

    const newTasks: UploadTaskItem[] = files.map((file) => {
      const mediaKind = classifyUploadMediaKind(file);
      return {
        id: `up_${Date.now()}_${++uidCounter}`,
        file,
        folderId,
        visibility,
        name: file.name,
        size: file.size,
        mediaKind,
        previewUrl: createTaskPreviewUrl(file, mediaKind),
        progress: 0,
        status: "queued",
      };
    });

    set((state) => ({
      tasks: [...state.tasks, ...newTasks],
    }));

    await processTasks(newTasks, set, get, onAnyFinished);
  },

  retryFailed: async (onAnyFinished) => {
    const failed = get().tasks.filter((t) => t.status === "error");
    if (failed.length === 0) return;

    const failedIds = new Set(failed.map((t) => t.id));
    set((state) => ({
      tasks: state.tasks.map((t) =>
        failedIds.has(t.id) ? { ...t, status: "queued", progress: 0, error: undefined } : t
      ),
    }));

    await processTasks(failed, set, get, onAnyFinished);
  },
}));
