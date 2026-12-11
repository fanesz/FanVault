import {
  CheckCircle2,
  ChevronUp,
  Loader2,
  RotateCcw,
  X,
  XCircle,
  Zap,
} from "lucide-react";
import { useNetworkStore, useUploadQueueStore } from "@stores/index";
import { AnimatePresence, motion } from "motion/react";

interface UploadProgressPillProps {
  liftForBottomDock?: boolean;
  hiddenWhenInlineVisible?: boolean;
  onRetryFinished?: () => void;
}

const IOS_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

export function UploadProgressPill({
  liftForBottomDock = false,
  hiddenWhenInlineVisible = false,
  onRetryFinished,
}: UploadProgressPillProps) {
  const tasks = useUploadQueueStore((s) => s.tasks);
  const isExpanded = useUploadQueueStore((s) => s.isExpanded);
  const setExpanded = useUploadQueueStore((s) => s.setExpanded);
  const clearCompleted = useUploadQueueStore((s) => s.clearCompleted);
  const retryFailed = useUploadQueueStore((s) => s.retryFailed);
  const mode = useNetworkStore((s) => s.mode);

  if (hiddenWhenInlineVisible || tasks.length === 0) return null;

  const total = tasks.length;
  const doneCount = tasks.filter((t) => t.status === "done").length;
  const errorCount = tasks.filter((t) => t.status === "error").length;
  const activeCount = tasks.filter(
    (t) => t.status === "queued" || t.status === "uploading"
  ).length;
  const avgProgress = Math.round(tasks.reduce((acc, t) => acc + t.progress, 0) / total);

  return (
    <div
      className={`fixed right-4 z-30 flex flex-col items-end gap-2 transition-[transform,bottom] duration-200 ${
        liftForBottomDock ? "bottom-32 lg:bottom-20" : "bottom-20 lg:bottom-4"
      }`}
    >
      <AnimatePresence>
        {isExpanded && (
          <motion.div
            initial={{ opacity: 0, y: 10, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.97 }}
            transition={{ duration: 0.2, ease: IOS_EASE }}
            className="glass-dock w-76 overflow-hidden rounded-2xl p-3 sm:w-84"
          >
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="text-xs font-semibold tabular-nums text-[var(--ink)]">
                Unggahan ({doneCount}/{total})
              </span>
              <div className="flex items-center gap-2">
                {errorCount > 0 && activeCount === 0 && (
                  <button
                    type="button"
                    onClick={() => void retryFailed(onRetryFinished)}
                    className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-soft)] px-2 py-1 text-xs font-medium text-[var(--accent)] transition-colors hover:opacity-90"
                  >
                    <RotateCcw className="h-3 w-3" strokeWidth={1.75} />
                    <span>Coba lagi</span>
                  </button>
                )}
                {activeCount === 0 && (
                  <button
                    type="button"
                    onClick={clearCompleted}
                    className="text-xs font-medium text-[var(--ink-muted)] hover:text-[var(--ink)]"
                  >
                    Tutup
                  </button>
                )}
              </div>
            </div>

            <div className="max-h-56 space-y-2 overflow-y-auto pr-1">
              {tasks.map((task) => (
                <div key={task.id} className="rounded-xl bg-[var(--bg-subtle)] p-2.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="truncate font-medium text-[var(--ink)]">{task.name}</span>
                    {task.status === "done" ? (
                      <CheckCircle2
                        className="h-4 w-4 shrink-0 text-[var(--lan)]"
                        strokeWidth={1.75}
                      />
                    ) : task.status === "error" ? (
                      <XCircle
                        className="h-4 w-4 shrink-0 text-[var(--danger)]"
                        strokeWidth={1.75}
                      />
                    ) : (
                      <span className="shrink-0 font-medium tabular-nums text-[var(--ink-muted)]">
                        {task.progress}%
                      </span>
                    )}
                  </div>
                  {task.status === "error" && task.error ? (
                    <p className="mt-1 text-xs text-[var(--danger)]">{task.error}</p>
                  ) : (
                    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[var(--border)]">
                      <div
                        className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-200"
                        style={{ width: `${task.progress}%` }}
                      />
                    </div>
                  )}
                </div>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <motion.div
        initial={{ opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.2, ease: IOS_EASE }}
        className="glass-dock flex items-center gap-2 rounded-full px-3.5 py-2"
      >
        <button
          type="button"
          onClick={() => setExpanded(!isExpanded)}
          className="flex items-center gap-2 text-xs font-medium tabular-nums text-[var(--ink)]"
        >
          {activeCount > 0 ? (
            <Loader2 className="h-4 w-4 animate-spin text-[var(--accent)]" strokeWidth={1.75} />
          ) : errorCount > 0 ? (
            <XCircle className="h-4 w-4 text-[var(--danger)]" strokeWidth={1.75} />
          ) : (
            <CheckCircle2 className="h-4 w-4 text-[var(--lan)]" strokeWidth={1.75} />
          )}

          <span>
            {activeCount > 0
              ? `Mengunggah ${Math.min(total, doneCount + 1)}/${total} • ${avgProgress}%`
              : errorCount > 0
                ? `${doneCount} berhasil, ${errorCount} gagal`
                : `${total} file selesai`}
          </span>

          {mode === "local" && activeCount > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-[var(--lan-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--lan)]">
              <Zap className="h-2.5 w-2.5" strokeWidth={1.75} />
              <span>Lokal</span>
            </span>
          )}

          <ChevronUp
            className={`h-4 w-4 text-[var(--ink-muted)] transition-transform duration-200 ${
              isExpanded ? "rotate-180" : ""
            }`}
            strokeWidth={1.6}
          />
        </button>

        {errorCount > 0 && activeCount === 0 && (
          <button
            type="button"
            onClick={() => void retryFailed(onRetryFinished)}
            className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--accent)] hover:opacity-90"
          >
            Ulangi
          </button>
        )}

        {activeCount === 0 && (
          <button
            type="button"
            onClick={clearCompleted}
            aria-label="Bersihkan"
            className="rounded-full p-0.5 text-[var(--ink-muted)] transition-colors hover:bg-[var(--bg-subtle)] hover:text-[var(--ink)]"
          >
            <X className="h-3.5 w-3.5" strokeWidth={1.75} />
          </button>
        )}
      </motion.div>
    </div>
  );
}
