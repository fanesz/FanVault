import { create } from "zustand";
import { getApiErrorMessage } from "@stores/shared";
import { vaultService } from "./vault.service";

export interface UploadTaskItem {
  id: string;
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
    onAnyFinished?: () => void
  ) => Promise<void>;
  clearCompleted: () => void;
}

let uidCounter = 0;

export const useUploadQueueStore = create<UploadQueueState>((set, get) => ({
  tasks: [],
  isExpanded: false,

  setExpanded: (isExpanded) => set({ isExpanded }),

  clearCompleted: () =>
    set((state) => ({
      tasks: state.tasks.filter((t) => t.status === "queued" || t.status === "uploading"),
      isExpanded: false,
    })),

  enqueueFiles: async (files, folderId, onAnyFinished) => {
    if (files.length === 0) return;

    const newTasks: UploadTaskItem[] = files.map((file) => ({
      id: `up_${Date.now()}_${++uidCounter}`,
      name: file.name,
      size: file.size,
      progress: 0,
      status: "queued",
    }));

    set((state) => ({
      tasks: [...state.tasks, ...newTasks],
    }));

    let cursor = 0;
    const concurrency = Math.min(3, files.length);

    const runWorker = async () => {
      while (true) {
        const idx = cursor++;
        if (idx >= files.length) break;

        const file = files[idx];
        const task = newTasks[idx];

        set((state) => ({
          tasks: state.tasks.map((t) =>
            t.id === task.id ? { ...t, status: "uploading", progress: 2 } : t
          ),
        }));

        try {
          await vaultService.uploadFileSmart(file, folderId, (percent) => {
            set((state) => ({
              tasks: state.tasks.map((t) => (t.id === task.id ? { ...t, progress: percent } : t)),
            }));
          });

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

    // Auto-clear cleanly if all succeeded after a brief moment
    const hasErrors = get().tasks.some((t) => t.status === "error");
    const stillActive = get().tasks.some(
      (t) => t.status === "queued" || t.status === "uploading"
    );
    if (!hasErrors && !stillActive) {
      window.setTimeout(() => {
        const current = get().tasks;
        if (
          current.length > 0 &&
          current.every((t) => t.status === "done")
        ) {
          set({ tasks: [], isExpanded: false });
        }
      }, 2600);
    }
  },
}));
