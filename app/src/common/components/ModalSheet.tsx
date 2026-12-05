import type React from "react";
import { useEffect } from "react";
import { X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";

interface ModalSheetProps {
  open: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  maxWidthClass?: string;
}

const IOS_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

export function ModalSheet({
  open,
  title,
  onClose,
  children,
  maxWidthClass = "max-w-md",
}: ModalSheetProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18, ease: IOS_EASE }}
            onClick={onClose}
            className="fixed inset-0 bg-black/45 backdrop-blur-xs"
          />

          <motion.div
            initial={{ y: 20, opacity: 0, scale: 0.98 }}
            animate={{ y: 0, opacity: 1, scale: 1 }}
            exit={{ y: 20, opacity: 0, scale: 0.98 }}
            transition={{ duration: 0.22, ease: IOS_EASE }}
            className={`glass-dock relative z-10 w-full ${maxWidthClass} max-h-[88vh] overflow-y-auto rounded-t-[20px] p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:rounded-[20px] sm:pb-5`}
          >
            <div className="mb-4 flex items-center justify-between gap-3">
              <h2 className="truncate text-base font-semibold text-[var(--ink)]">{title}</h2>
              <button
                type="button"
                onClick={onClose}
                aria-label="Tutup"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--bg-subtle)] text-[var(--ink-muted)] transition-colors hover:text-[var(--ink)] active:scale-[0.96]"
              >
                <X className="h-4 w-4" strokeWidth={1.75} />
              </button>
            </div>
            {children}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
