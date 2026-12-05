import { useEffect, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { ThumbHashCanvas } from "@components/ThumbHashCanvas";
import { buildMediaUrl, type FileItem } from "@stores/index";
import { formatBytes, formatShortDate } from "@utils/format";
import { AnimatePresence, motion } from "motion/react";

interface LightboxProps {
  files: FileItem[];
  activeId: string | null;
  canDelete: boolean;
  onClose: () => void;
  onSelectId: (id: string) => void;
  onDownload: (file: FileItem) => void;
  onDelete: (file: FileItem) => void;
}

export function Lightbox({
  files,
  activeId,
  canDelete,
  onClose,
  onSelectId,
  onDownload,
  onDelete,
}: LightboxProps) {
  const [zoomed, setZoomed] = useState(false);
  const [previewLoaded, setPreviewLoaded] = useState(false);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);

  const index = activeId ? files.findIndex((f) => f.id === activeId) : -1;
  const activeFile = index >= 0 ? files[index] : null;
  const hasPrev = index > 0;
  const hasNext = index >= 0 && index < files.length - 1;

  useEffect(() => {
    setZoomed(false);
    setPreviewLoaded(false);
  }, [activeId]);

  useEffect(() => {
    if (!activeFile) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowLeft" && hasPrev) onSelectId(files[index - 1].id);
      if (e.key === "ArrowRight" && hasNext) onSelectId(files[index + 1].id);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeFile, files, hasNext, hasPrev, index, onClose, onSelectId]);

  return (
    <AnimatePresence>
      {activeFile && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          className="fixed inset-0 z-50 flex flex-col bg-black/95 text-white"
        >
          {/* Top toolbar */}
          <div className="flex items-center justify-between gap-2 px-3 py-3 sm:px-5">
            <div className="flex min-w-0 items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                aria-label="Tutup"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20"
              >
                <X className="h-5 w-5" />
              </button>
              <div className="min-w-0">
                <div className="truncate text-sm font-bold">{activeFile.name}</div>
                <div className="text-xs text-white/65">
                  {formatBytes(activeFile.sizeBytes)} •{" "}
                  {formatShortDate(activeFile.takenAt ?? activeFile.createdAt)}
                </div>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              {activeFile.mediaKind === "image" && (
                <button
                  type="button"
                  onClick={() => setZoomed((z) => !z)}
                  aria-label="Perbesar"
                  className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10 hover:bg-white/20"
                >
                  {zoomed ? <ZoomOut className="h-5 w-5" /> : <ZoomIn className="h-5 w-5" />}
                </button>
              )}

              {canDelete && (
                <button
                  type="button"
                  onClick={() => onDelete(activeFile)}
                  aria-label="Hapus"
                  className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-red-300 hover:bg-red-500/30"
                >
                  <Trash2 className="h-5 w-5" />
                </button>
              )}

              <motion.button
                type="button"
                whileTap={{ scale: 0.94 }}
                onClick={() => onDownload(activeFile)}
                className="inline-flex h-10 items-center gap-2 rounded-full bg-[var(--accent)] px-4 text-sm font-bold text-white hover:bg-[var(--accent-hover)]"
              >
                <Download className="h-4 w-4" />
                <span>Unduh HD</span>
              </motion.button>
            </div>
          </div>

          {/* Stage */}
          <div
            className="relative flex flex-1 items-center justify-center overflow-hidden p-2 sm:p-6"
            onTouchStart={(e) => {
              if (e.touches.length === 1) {
                touchStartRef.current = {
                  x: e.touches[0].clientX,
                  y: e.touches[0].clientY,
                };
              }
            }}
            onTouchEnd={(e) => {
              if (!touchStartRef.current || e.changedTouches.length === 0) return;
              const dx = e.changedTouches[0].clientX - touchStartRef.current.x;
              const dy = e.changedTouches[0].clientY - touchStartRef.current.y;
              touchStartRef.current = null;
              if (Math.abs(dy) > 90 && Math.abs(dy) > Math.abs(dx)) {
                onClose();
                return;
              }
              if (dx > 60 && hasPrev) onSelectId(files[index - 1].id);
              if (dx < -60 && hasNext) onSelectId(files[index + 1].id);
            }}
          >
            {hasPrev && (
              <button
                type="button"
                onClick={() => onSelectId(files[index - 1].id)}
                aria-label="Sebelumnya"
                className="absolute left-3 z-20 flex h-12 w-12 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur-sm hover:bg-black/75"
              >
                <ChevronLeft className="h-6 w-6" />
              </button>
            )}

            {hasNext && (
              <button
                type="button"
                onClick={() => onSelectId(files[index + 1].id)}
                aria-label="Berikutnya"
                className="absolute right-3 z-20 flex h-12 w-12 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur-sm hover:bg-black/75"
              >
                <ChevronRight className="h-6 w-6" />
              </button>
            )}

            {activeFile.mediaKind === "image" ? (
              <motion.div
                key={activeFile.id}
                layoutId={`media-card-${activeFile.id}`}
                transition={{ type: "spring", stiffness: 360, damping: 32 }}
                className={`relative flex max-h-full max-w-full items-center justify-center ${
                  zoomed ? "cursor-zoom-out overflow-auto" : "cursor-zoom-in"
                }`}
                onClick={() => setZoomed((z) => !z)}
              >
                {!previewLoaded && (
                  <ThumbHashCanvas
                    hash={activeFile.thumbhash}
                    className="max-h-[82vh] max-w-[92vw] rounded-xl object-contain"
                  />
                )}
                <img
                  src={buildMediaUrl(activeFile.id, "preview")}
                  alt={activeFile.name}
                  onLoad={() => setPreviewLoaded(true)}
                  className={`rounded-xl object-contain transition-transform duration-200 ${
                    zoomed ? "max-h-none max-w-none scale-150" : "max-h-[82vh] max-w-[92vw]"
                  }`}
                />
              </motion.div>
            ) : activeFile.mediaKind === "video" ? (
              <video
                key={activeFile.id}
                src={buildMediaUrl(activeFile.id, "download", { inline: true })}
                controls
                autoPlay
                playsInline
                className="max-h-[82vh] max-w-[94vw] rounded-xl bg-black"
              />
            ) : (
              <div className="flex flex-col items-center gap-4 rounded-3xl bg-white/10 p-8 text-center">
                <FileText className="h-14 w-14 text-[var(--accent)]" />
                <div>
                  <p className="text-base font-bold">{activeFile.name}</p>
                  <p className="mt-1 text-sm text-white/70">
                    {formatBytes(activeFile.sizeBytes)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onDownload(activeFile)}
                  className="inline-flex h-11 items-center gap-2 rounded-xl bg-[var(--accent)] px-5 text-sm font-bold text-white"
                >
                  <Download className="h-4 w-4" />
                  <span>Unduh File</span>
                </button>
              </div>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
