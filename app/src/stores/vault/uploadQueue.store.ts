import { create } from "zustand";
import { getApiErrorMessage } from "@stores/shared";
import { seedFromUploadedFile } from "./mediaCache";
import { vaultService } from "./vault.service";
import type { ItemVisibility } from "./vault.types";

export interface UploadTaskItem {
  id: string;
  file: File;
  folderId: string | null;
  visibility: ItemVisibility;
  name: string;
  size: number;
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
  const concurrency = Math.min(3, targetTasks.length);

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

        set((state) => ({
          tasks: state.tasks.map((t) =>
            t.id === task.id ? { ...t, status: "done", progress: 100 } : t
          ),
        }));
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
    set((state) => ({
      tasks: state.tasks.filter((t) => t.status === "queued" || t.status === "uploading"),
      isExpanded: false,
    })),

  enqueueFiles: async (files, folderId, visibility, onAnyFinished) => {
    if (files.length === 0) return;

    const newTasks: UploadTaskItem[] = files.map((file) => ({
      id: `up_${Date.now()}_${++uidCounter}`,
      file,
      folderId,
      visibility,
      name: file.name,
      size: file.size,
      progress: 0,
      status: "queued",
    }));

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
