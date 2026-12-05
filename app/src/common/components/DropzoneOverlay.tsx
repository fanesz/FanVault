import { UploadCloud } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";

interface DropzoneOverlayProps {
  visible: boolean;
}

export function DropzoneOverlay({ visible }: DropzoneOverlayProps) {
  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-[var(--bg-canvas)]/80 p-6 backdrop-blur-sm"
        >
          <motion.div
            initial={{ scale: 0.92 }}
            animate={{ scale: 1 }}
            exit={{ scale: 0.94 }}
            transition={{ type: "spring", stiffness: 360, damping: 28 }}
            className="flex flex-col items-center gap-3 rounded-3xl border-2 border-dashed border-[var(--accent)] bg-[var(--bg-surface)] px-10 py-12 text-center"
            style={{ boxShadow: "var(--shadow-dock)" }}
          >
            <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
              <UploadCloud className="h-8 w-8" />
            </div>
            <p className="text-lg font-bold text-[var(--ink)]">Lepas untuk mengunggah</p>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
