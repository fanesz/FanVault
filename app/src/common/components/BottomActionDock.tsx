import { CheckSquare, Download, Trash2, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";

interface BottomActionDockProps {
  selectedCount: number;
  totalCount: number;
  canDelete: boolean;
  isDownloading: boolean;
  isDeleting: boolean;
  onSelectAll: () => void;
  onDownload: () => void;
  onDelete: () => void;
  onCancel: () => void;
}

export function BottomActionDock({
  selectedCount,
  totalCount,
  canDelete,
  isDownloading,
  isDeleting,
  onSelectAll,
  onDownload,
  onDelete,
  onCancel,
}: BottomActionDockProps) {
  const allSelected = totalCount > 0 && selectedCount >= totalCount;

  return (
    <AnimatePresence>
      {selectedCount > 0 && (
        <motion.div
          initial={{ y: 96, opacity: 0, scale: 0.96 }}
          animate={{ y: 0, opacity: 1, scale: 1 }}
          exit={{ y: 96, opacity: 0, scale: 0.96 }}
          transition={{ type: "spring", stiffness: 420, damping: 32 }}
          className="fixed inset-x-0 bottom-4 z-40 mx-auto flex w-[calc(100%-1.5rem)] max-w-xl items-center justify-between gap-2 rounded-2xl border border-[var(--border)] bg-[var(--bg-surface)]/95 px-3 py-2.5 backdrop-blur-md"
          style={{ boxShadow: "var(--shadow-dock)" }}
        >
          <div className="flex items-center gap-2">
            <motion.button
              type="button"
              whileTap={{ scale: 0.92 }}
              onClick={onCancel}
              aria-label="Batal pilih"
              className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--bg-subtle)] text-[var(--ink)] hover:opacity-85"
            >
              <X className="h-5 w-5" />
            </motion.button>
            <div className="px-1">
              <div className="text-sm font-bold text-[var(--ink)]">{selectedCount} dipilih</div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <motion.button
              type="button"
              whileTap={{ scale: 0.94 }}
              onClick={onSelectAll}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-[var(--bg-subtle)] px-3 text-xs font-semibold text-[var(--ink)] sm:text-sm"
            >
              <CheckSquare className="h-4 w-4" />
              <span>{allSelected ? "Lepas" : "Semua"}</span>
            </motion.button>

            {canDelete && (
              <motion.button
                type="button"
                whileTap={{ scale: 0.94 }}
                disabled={isDeleting}
                onClick={onDelete}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-[var(--danger-soft)] px-3 text-xs font-semibold text-[var(--danger)] disabled:opacity-50 sm:text-sm"
              >
                <Trash2 className="h-4 w-4" />
                <span>Hapus</span>
              </motion.button>
            )}

            <motion.button
              type="button"
              whileTap={{ scale: 0.95 }}
              disabled={isDownloading}
              onClick={onDownload}
              className="inline-flex h-10 items-center gap-2 rounded-xl bg-[var(--accent)] px-4 text-sm font-bold text-white transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
            >
              <Download className="h-4 w-4" />
              <span>Unduh ({selectedCount})</span>
            </motion.button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
