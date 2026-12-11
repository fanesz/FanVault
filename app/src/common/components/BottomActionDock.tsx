import {
  CheckSquare,
  Copy,
  Download,
  FolderInput,
  Info,
  Scissors,
  Trash2,
  X,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";

interface BottomActionDockProps {
  selectedCount: number;
  selectedFileCount: number;
  totalCount: number;
  canMoveOrCut: boolean;
  canDelete: boolean;
  isDownloading: boolean;
  isDeleting: boolean;
  onSelectAll: () => void;
  onInfo?: () => void;
  onMove: () => void;
  onCopy: () => void;
  onCut: () => void;
  onDownload: () => void;
  onDelete: () => void;
  onCancel: () => void;
}

const IOS_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

export function BottomActionDock({
  selectedCount,
  selectedFileCount,
  totalCount,
  canMoveOrCut,
  canDelete,
  isDownloading,
  isDeleting,
  onSelectAll,
  onInfo,
  onMove,
  onCopy,
  onCut,
  onDownload,
  onDelete,
  onCancel,
}: BottomActionDockProps) {
  const allSelected = totalCount > 0 && selectedCount >= totalCount;

  return (
    <AnimatePresence>
      {selectedCount > 0 && (
        <motion.div
          initial={{ y: 20, opacity: 0, scale: 0.98 }}
          animate={{ y: 0, opacity: 1, scale: 1 }}
          exit={{ y: 20, opacity: 0, scale: 0.98 }}
          transition={{ duration: 0.2, ease: IOS_EASE }}
          className="pointer-events-none fixed inset-x-0 bottom-3 z-40 flex justify-center px-3 pb-[env(safe-area-inset-bottom)] sm:bottom-4"
        >
          <div className="glass-dock pointer-events-auto flex w-full max-w-md flex-col gap-2 rounded-[20px] p-2.5 md:w-fit md:max-w-[calc(100vw-2rem)] md:flex-row md:items-center md:gap-2.5 md:rounded-2xl md:px-3 md:py-2">
            {/* Top / Left: Cancel + Count + Select All */}
            <div className="flex items-center justify-between gap-2 md:justify-start">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onCancel}
                  aria-label="Batal pilih"
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--bg-subtle)] text-[var(--ink)] transition-colors hover:bg-[var(--border)] active:scale-[0.96]"
                >
                  <X className="h-4 w-4" strokeWidth={1.75} />
                </button>
                <span className="whitespace-nowrap px-1 text-sm font-semibold tabular-nums text-[var(--ink)]">
                  {selectedCount} dipilih
                </span>
              </div>

              <button
                type="button"
                onClick={onSelectAll}
                className="inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-[var(--bg-subtle)] px-3 text-xs font-medium text-[var(--ink)] transition-colors hover:bg-[var(--border)] active:scale-[0.97]"
              >
                <CheckSquare className="h-3.5 w-3.5 shrink-0" strokeWidth={1.6} />
                <span>{allSelected ? "Lepas semua" : "Pilih semua"}</span>
              </button>
            </div>

            <div className="hidden h-5 w-px shrink-0 bg-[var(--border)] md:block" />

            {/* Bottom / Right: Action Buttons (never clipped) */}
            <div className="flex flex-wrap items-center justify-between gap-1.5 md:flex-nowrap md:justify-end">
              {onInfo && (
                <button
                  type="button"
                  onClick={onInfo}
                  className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-[var(--bg-subtle)] px-3 text-xs font-medium text-[var(--ink)] transition-colors hover:bg-[var(--border)] active:scale-[0.97] md:flex-none"
                >
                  <Info
                    className="h-4 w-4 shrink-0 text-[var(--accent)]"
                    strokeWidth={1.6}
                  />
                  <span>Info</span>
                </button>
              )}

              {canMoveOrCut && (
                <button
                  type="button"
                  onClick={onMove}
                  className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-[var(--bg-subtle)] px-3 text-xs font-medium text-[var(--ink)] transition-colors hover:bg-[var(--border)] active:scale-[0.97] md:flex-none"
                >
                  <FolderInput
                    className="h-4 w-4 shrink-0 text-[var(--accent)]"
                    strokeWidth={1.6}
                  />
                  <span>Pindah</span>
                </button>
              )}

              <button
                type="button"
                onClick={onCopy}
                className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-[var(--bg-subtle)] px-3 text-xs font-medium text-[var(--ink)] transition-colors hover:bg-[var(--border)] active:scale-[0.97] md:flex-none"
              >
                <Copy
                  className="h-4 w-4 shrink-0 text-[var(--ink-secondary)]"
                  strokeWidth={1.6}
                />
                <span>Salin</span>
              </button>

              {canMoveOrCut && (
                <button
                  type="button"
                  onClick={onCut}
                  className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-[var(--bg-subtle)] px-3 text-xs font-medium text-[var(--ink)] transition-colors hover:bg-[var(--border)] active:scale-[0.97] md:flex-none"
                >
                  <Scissors
                    className="h-4 w-4 shrink-0 text-[var(--ink-secondary)]"
                    strokeWidth={1.6}
                  />
                  <span>Potong</span>
                </button>
              )}

              {canDelete && (
                <button
                  type="button"
                  disabled={isDeleting}
                  onClick={onDelete}
                  className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-[var(--danger-soft)] px-3 text-xs font-medium text-[var(--danger)] transition-colors hover:opacity-90 active:scale-[0.97] disabled:opacity-50 md:flex-none"
                >
                  <Trash2 className="h-4 w-4 shrink-0" strokeWidth={1.6} />
                  <span>Hapus</span>
                </button>
              )}

              {selectedFileCount > 0 && (
                <button
                  type="button"
                  disabled={isDownloading}
                  onClick={onDownload}
                  className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-[var(--accent)] px-3.5 text-xs font-semibold text-white transition-colors hover:bg-[var(--accent-hover)] active:scale-[0.97] disabled:opacity-50 md:flex-none"
                >
                  <Download className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                  <span className="tabular-nums">Unduh ({selectedFileCount})</span>
                </button>
              )}
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
