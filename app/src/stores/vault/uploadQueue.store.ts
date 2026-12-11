import { create } from "zustand";
import { getApiErrorMessage } from "@stores/shared";
import { ensureFreshAccessToken } from "@stores/shared/client";
import { seedFromUploadedFile } from "./mediaCache";
import { isMobileUploadProfile, vaultService } from "./vault.service";
import type { ItemVisibility, MediaKind } from "./vault.types";

const MAX_INLINE_PREVIEW_BYTES = 12 * 1024 * 1024; // 12 MB
const BULK_LOW_MEMORY_THRESHOLD = 8;
const REVALIDATE_THROTTLE_MS = 4_000;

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
  file?: File;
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
let activePumpPromise: Promise<void> | null = null;
let latestOnAnyFinished: (() => void) | undefined;
let lastRevalidateAt = 0;
let finishedSinceRevalidate = 0;
let clearDoneTimer: number | null = null;

function maybeThrottledRevalidate(force = false) {
  if (!latestOnAnyFinished) return;
  if (!force) {
    const now = Date.now();
    if (now - lastRevalidateAt < REVALIDATE_THROTTLE_MS && finishedSinceRevalidate < 10) {
      return;
    }
  }
  if (finishedSinceRevalidate === 0 && !force) return;
  lastRevalidateAt = Date.now();
  finishedSinceRevalidate = 0;
  latestOnAnyFinished();
}

function scheduleClearCompleted(
  set: (fn: (state: UploadQueueState) => Partial<UploadQueueState>) => void,
  get: () => UploadQueueState
) {
  if (clearDoneTimer !== null) {
    window.clearTimeout(clearDoneTimer);
    clearDoneTimer = null;
  }
  clearDoneTimer = window.setTimeout(() => {
    clearDoneTimer = null;
    const current = get().tasks;
    if (current.length > 0 && current.every((t) => t.status === "done")) {
      for (const t of current) {
        revokePreviewUrl(t.previewUrl);
      }
      set(() => ({ tasks: [], isExpanded: false }));
    }
  }, 2600);
}

function ensurePumpRunning(
  set: (fn: (state: UploadQueueState) => Partial<UploadQueueState>) => void,
  get: () => UploadQueueState
): Promise<void> {
  if (activePumpPromise) {
    return activePumpPromise;
  }

  activePumpPromise = (async () => {
    const mobile = isMobileUploadProfile();
    const concurrency = mobile ? 1 : 3;

    // Ensure token is fresh once before starting a bulk upload batch
    await ensureFreshAccessToken().catch(() => null);

    const claimNextTask = (): UploadTaskItem | null => {
      const next = get().tasks.find((t) => t.status === "queued" && t.file);
      if (!next) return null;
      set((state) => ({
        tasks: state.tasks.map((t) =>
          t.id === next.id
            ? { ...t, status: "uploading", progress: 2, error: undefined }
            : t
        ),
      }));
      return next;
    };

    const runWorker = async () => {
      while (true) {
        const task = claimNextTask();
        if (!task || !task.file) break;

        const lowMemoryMode =
          mobile || get().tasks.length > BULK_LOW_MEMORY_THRESHOLD;

        let lastReportedProgress = 2;
        try {
          const uploaded = await vaultService.uploadFileSmart(
            task.file,
            task.folderId,
            task.visibility,
            (percent) => {
              // Avoid spamming Zustand re-renders on tiny 1% ticks during large batches
              if (percent < 99 && percent - lastReportedProgress < 5) return;
              lastReportedProgress = percent;
              set((state) => ({
                tasks: state.tasks.map((t) =>
                  t.id === task.id ? { ...t, progress: percent } : t
                ),
              }));
            }
          );

          // On mobile / bulk batches, skip heavy client-side bitmap decode & IndexedDB seeding
          // so iOS Safari/PWA WebContent never hits OOM or storage quota pressure.
          if (uploaded?.id && !lowMemoryMode) {
            seedFromUploadedFile(uploaded.id, task.file);
          }

          const finishedPreviewUrl = get().tasks.find((t) => t.id === task.id)?.previewUrl;
          // Immediately drop the File reference once uploaded so the browser can reclaim memory
          set((state) => ({
            tasks: state.tasks.map((t) =>
              t.id === task.id
                ? { ...t, file: undefined, previewUrl: undefined, status: "done", progress: 100 }
                : t
            ),
          }));
          if (finishedPreviewUrl) {
            revokePreviewUrl(finishedPreviewUrl);
          }

          finishedSinceRevalidate += 1;
          maybeThrottledRevalidate(false);

          // Tiny yield on mobile between files so WebKit can run GC & stay responsive
          if (mobile) {
            await new Promise((r) => window.setTimeout(r, 40));
          }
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

    try {
      await Promise.all(Array.from({ length: concurrency }, runWorker));
    } finally {
      activePumpPromise = null;
    }

    if (finishedSinceRevalidate > 0) {
      maybeThrottledRevalidate(true);
    }

    // If new tasks arrived right as workers exited, continue pumping them
    if (get().tasks.some((t) => t.status === "queued" && t.file)) {
      return ensurePumpRunning(set, get);
    }

    const hasErrors = get().tasks.some((t) => t.status === "error");
    const stillActive = get().tasks.some(
      (t) => t.status === "queued" || t.status === "uploading"
    );
    if (!hasErrors && !stillActive) {
      scheduleClearCompleted(set, get);
    }
  })();

  return activePumpPromise;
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

    if (clearDoneTimer !== null) {
      window.clearTimeout(clearDoneTimer);
      clearDoneTimer = null;
    }
    if (onAnyFinished) {
      latestOnAnyFinished = onAnyFinished;
    }

    const skipInlinePreviews =
      isMobileUploadProfile() || files.length > BULK_LOW_MEMORY_THRESHOLD;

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
        previewUrl: skipInlinePreviews ? undefined : createTaskPreviewUrl(file, mediaKind),
        progress: 0,
        status: "queued",
      };
    });

    set((state) => ({
      tasks: [...state.tasks, ...newTasks],
    }));

    await ensurePumpRunning(set, get);
  },

  retryFailed: async (onAnyFinished) => {
    const failed = get().tasks.filter((t) => t.status === "error" && t.file);
    if (failed.length === 0) return;

    if (onAnyFinished) {
      latestOnAnyFinished = onAnyFinished;
    }

    const failedIds = new Set(failed.map((t) => t.id));
    set((state) => ({
      tasks: state.tasks.map((t) =>
        failedIds.has(t.id) ? { ...t, status: "queued", progress: 0, error: undefined } : t
      ),
    }));

    await ensurePumpRunning(set, get);
  },
}));
