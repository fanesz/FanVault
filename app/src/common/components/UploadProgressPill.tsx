import { CheckCircle2, ChevronUp, Loader2, X, XCircle, Zap } from "lucide-react";
import { useNetworkStore, useUploadQueueStore } from "@stores/index";
import { AnimatePresence, motion } from "motion/react";

export function UploadProgressPill() {
  const tasks = useUploadQueueStore((s) => s.tasks);
  const isExpanded = useUploadQueueStore((s) => s.isExpanded);
  const setExpanded = useUploadQueueStore((s) => s.setExpanded);
  const clearCompleted = useUploadQueueStore((s) => s.clearCompleted);
  const mode = useNetworkStore((s) => s.mode);

  if (tasks.length === 0) return null;

  const total = tasks.length;
  const doneCount = tasks.filter((t) => t.status === "done").length;
  const errorCount = tasks.filter((t) => t.status === "error").length;
  const activeCount = tasks.filter(
    (t) => t.status === "queued" || t.status === "uploading"
  ).length;
  const avgProgress = Math.round(tasks.reduce((acc, t) => acc + t.progress, 0) / total);

  return (
    <div className="fixed bottom-4 right-4 z-30 flex flex-col items-end gap-2">
      <AnimatePresence>
        {isExpanded && (
          <motion.div
            initial={{ opacity: 0, y: 12, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.96 }}
            transition={{ type: "spring", stiffness: 420, damping: 32 }}
            className="w-72 overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--bg-surface)] p-3 sm:w-80"
            style={{ boxShadow: "var(--shadow-dock)" }}
          >
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-bold text-[var(--ink)]">
                Unggahan ({doneCount}/{total})
              </span>
              {activeCount === 0 && (
                <button
                  type="button"
                  onClick={clearCompleted}
                  className="text-xs font-semibold text-[var(--ink-muted)] hover:text-[var(--ink)]"
                >
                  Tutup
                </button>
              )}
            </div>
            <div className="max-h-56 space-y-2 overflow-y-auto pr-1">
              {tasks.map((task) => (
                <div key={task.id} className="rounded-xl bg-[var(--bg-elevated)] p-2">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="truncate font-medium text-[var(--ink)]">{task.name}</span>
                    {task.status === "done" ? (
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--lan)]" />
                    ) : task.status === "error" ? (
                      <XCircle className="h-4 w-4 shrink-0 text-[var(--danger)]" />
                    ) : (
                      <span className="shrink-0 font-semibold text-[var(--ink-muted)]">
                        {task.progress}%
                      </span>
                    )}
                  </div>
                  {task.status === "error" && task.error ? (
                    <p className="mt-1 text-[11px] text-[var(--danger)]">{task.error}</p>
                  ) : (
                    <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                      <div
                        className="h-full rounded-full bg-[var(--accent)] transition-all duration-200"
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
        layout
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        className="flex items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--bg-surface)] px-3.5 py-2"
        style={{ boxShadow: "var(--shadow-dock)" }}
      >
        <button
          type="button"
          onClick={() => setExpanded(!isExpanded)}
          className="flex items-center gap-2 text-xs font-semibold text-[var(--ink)]"
        >
          {activeCount > 0 ? (
            <Loader2 className="h-4 w-4 animate-spin text-[var(--accent)]" />
          ) : errorCount > 0 ? (
            <XCircle className="h-4 w-4 text-[var(--danger)]" />
          ) : (
            <CheckCircle2 className="h-4 w-4 text-[var(--lan)]" />
          )}

          <span>
            {activeCount > 0
              ? `Mengunggah ${doneCount + 1}/${total} • ${avgProgress}%`
              : errorCount > 0
                ? `${doneCount} berhasil, ${errorCount} gagal`
                : `${total} file selesai`}
          </span>

          {mode === "local" && activeCount > 0 && (
            <span className="inline-flex items-center gap-0.5 rounded-full bg-[var(--lan-soft)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--lan)]">
              <Zap className="h-2.5 w-2.5 fill-current" />
              Lokal
            </span>
          )}

          <ChevronUp
            className={`h-4 w-4 text-[var(--ink-muted)] transition-transform ${
              isExpanded ? "rotate-180" : ""
            }`}
          />
        </button>

        {activeCount === 0 && (
          <button
            type="button"
            onClick={clearCompleted}
            aria-label="Bersihkan"
            className="rounded-full p-0.5 text-[var(--ink-muted)] hover:bg-[var(--bg-subtle)]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </motion.div>
    </div>
  );
}
