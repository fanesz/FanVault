import { useEffect } from "react";
import { AlertTriangle } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useConfirmStore } from "./confirmStore";

const IOS_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

export function ConfirmDialog() {
  const isOpen = useConfirmStore((s) => s.isOpen);
  const options = useConfirmStore((s) => s.options);
  const close = useConfirmStore((s) => s.close);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        close(false);
      } else if (e.key === "Enter") {
        e.preventDefault();
        close(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, close]);

  const isDanger = options?.variant === "danger";

  return (
    <AnimatePresence>
      {isOpen && options && (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="confirm-dialog-title"
          className="fixed inset-0 z-[70] flex items-center justify-center p-4"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16, ease: IOS_EASE }}
            onClick={() => close(false)}
            className="fixed inset-0 bg-black/45 backdrop-blur-xs"
          />

          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={{ duration: 0.2, ease: IOS_EASE }}
            className="glass-dock relative z-10 w-full max-w-sm overflow-hidden rounded-[20px] p-5 text-[var(--ink)]"
          >
            <div className="flex items-start gap-3">
              {isDanger && (
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--danger-soft)] text-[var(--danger)]">
                  <AlertTriangle className="h-[18px] w-[18px]" strokeWidth={1.6} />
                </div>
              )}
              <div className="min-w-0 flex-1">
                <h2
                  id="confirm-dialog-title"
                  className="break-words [overflow-wrap:anywhere] text-base font-semibold leading-snug text-[var(--ink)]"
                >
                  {options.title}
                </h2>
                {options.description && (
                  <p className="mt-1.5 break-words [overflow-wrap:anywhere] text-sm leading-relaxed text-[var(--ink-secondary)]">
                    {options.description}
                  </p>
                )}
              </div>
            </div>

            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => close(false)}
                className="h-10 rounded-xl bg-[var(--bg-subtle)] px-4 text-sm font-medium text-[var(--ink)] transition-colors hover:bg-[var(--border)] active:scale-[0.98]"
              >
                {options.cancelLabel ?? "Batal"}
              </button>
              <button
                type="button"
                autoFocus
                onClick={() => close(true)}
                className={`h-10 rounded-xl px-4 text-sm font-semibold text-white transition-colors active:scale-[0.98] ${
                  isDanger
                    ? "bg-[var(--danger)] hover:opacity-90"
                    : "bg-[var(--accent)] hover:bg-[var(--accent-hover)]"
                }`}
              >
                {options.confirmLabel ?? "Lanjutkan"}
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
