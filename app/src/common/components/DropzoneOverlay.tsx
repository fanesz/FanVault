import { UploadCloud } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";

interface DropzoneOverlayProps {
  visible: boolean;
}

const IOS_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

export function DropzoneOverlay({ visible }: DropzoneOverlayProps) {
  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16, ease: IOS_EASE }}
          className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-6 backdrop-blur-sm"
        >
          <motion.div
            initial={{ scale: 0.95, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.96, opacity: 0 }}
            transition={{ duration: 0.2, ease: IOS_EASE }}
            className="glass-dock flex flex-col items-center gap-3 rounded-[20px] border border-dashed border-[var(--accent)] px-10 py-10 text-center"
          >
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
              <UploadCloud className="h-7 w-7" strokeWidth={1.6} />
            </div>
            <div>
              <p className="text-base font-semibold text-[var(--ink)]">Lepas untuk mengunggah</p>
              <p className="mt-1 text-xs text-[var(--ink-muted)]">
                File akan masuk ke lokasi yang sedang dibuka
              </p>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
