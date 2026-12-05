import { ClipboardPaste, Copy, Loader2, Scissors, X } from "lucide-react";
import { useVaultClipboardStore } from "@stores/index";
import { AnimatePresence, motion } from "motion/react";

interface ClipboardPasteBarProps {
  canUploadHere: boolean;
  isHiddenBySelection: boolean;
  isPasting: boolean;
  onPaste: () => void;
}

const IOS_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

export function ClipboardPasteBar({
  canUploadHere,
  isHiddenBySelection,
  isPasting,
  onPaste,
}: ClipboardPasteBarProps) {
  const clipboard = useVaultClipboardStore((s) => s.clipboard);
  const clearClipboard = useVaultClipboardStore((s) => s.clearClipboard);

  const visible = Boolean(clipboard) && !isHiddenBySelection;
  const totalItems = clipboard ? clipboard.fileIds.length + clipboard.folderIds.length : 0;

  return (
    <AnimatePresence>
      {visible && clipboard && (
        <motion.div
          initial={{ y: 20, opacity: 0, scale: 0.98 }}
          animate={{ y: 0, opacity: 1, scale: 1 }}
          exit={{ y: 20, opacity: 0, scale: 0.98 }}
          transition={{ duration: 0.2, ease: IOS_EASE }}
          className="fixed inset-x-0 bottom-3 z-40 mx-auto w-[calc(100%-1.5rem)] max-w-lg pb-[env(safe-area-inset-bottom)] sm:bottom-4"
        >
          <div className="glass-dock flex items-center justify-between gap-3 rounded-2xl px-3.5 py-2.5">
            <div className="flex min-w-0 items-center gap-2.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
                {clipboard.mode === "cut" ? (
                  <Scissors className="h-4 w-4" strokeWidth={1.6} />
                ) : (
                  <Copy className="h-4 w-4" strokeWidth={1.6} />
                )}
              </div>
              <div className="min-w-0">
                <div className="truncate text-sm font-medium text-[var(--ink)]">
                  {clipboard.label || `${totalItems} item`}
                </div>
                <div className="text-xs text-[var(--ink-muted)]">
                  {clipboard.mode === "cut"
                    ? "Siap dipindahkan ke lokasi tujuan"
                    : "Siap disalin ke lokasi tujuan"}
                </div>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                disabled={!canUploadHere || isPasting}
                onClick={onPaste}
                title={
                  canUploadHere
                    ? "Tempel di lokasi ini"
                    : "Buka folder yang dapat ditulis untuk menempel"
                }
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 text-xs font-semibold text-white transition-colors hover:bg-[var(--accent-hover)] active:scale-[0.97] disabled:opacity-45"
              >
                {isPasting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.75} />
                ) : (
                  <ClipboardPaste className="h-3.5 w-3.5" strokeWidth={1.75} />
                )}
                <span>{isPasting ? "Memproses" : "Tempel di sini"}</span>
              </button>

              <button
                type="button"
                onClick={clearClipboard}
                aria-label="Batalkan clipboard"
                className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--bg-subtle)] text-[var(--ink-muted)] transition-colors hover:text-[var(--ink)] active:scale-[0.96]"
              >
                <X className="h-4 w-4" strokeWidth={1.75} />
              </button>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
