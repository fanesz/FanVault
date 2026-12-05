import { useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  Info,
  PencilLine,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { toast } from "sonner";
import { ThumbHashCanvas } from "@components/ThumbHashCanvas";
import {
  buildMediaUrl,
  getApiErrorMessage,
  peekMediaUrl,
  prefetchMedia,
  useCachedMedia,
  useRenameFileMutation,
  type FileItem,
} from "@stores/index";
import { formatBytes, formatShortDate } from "@utils/format";
import { AnimatePresence, motion } from "motion/react";

interface LightboxProps {
  files: FileItem[];
  activeId: string | null;
  canWriteFile: (file: FileItem) => boolean;
  canDeleteFile: (file: FileItem) => boolean;
  onClose: () => void;
  onSelectId: (id: string) => void;
  onDownload: (file: FileItem) => void;
  onDelete: (file: FileItem) => void;
}

const IOS_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

export function Lightbox({
  files,
  activeId,
  canWriteFile,
  canDeleteFile,
  onClose,
  onSelectId,
  onDownload,
  onDelete,
}: LightboxProps) {
  const [zoomed, setZoomed] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [draftName, setDraftName] = useState("");
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);

  const { trigger: renameFile, isMutating: isRenaming } = useRenameFileMutation();

  const index = activeId ? files.findIndex((f) => f.id === activeId) : -1;
  const activeFile = index >= 0 ? files[index] : null;
  const hasPrev = index > 0;
  const hasNext = index >= 0 && index < files.length - 1;

  const isImage = activeFile?.mediaKind === "image";
  const { url: previewUrl } = useCachedMedia(
    isImage && activeFile ? activeFile.id : null,
    "preview",
    activeFile?.thumbStatus
  );
  const thumbFallbackUrl =
    isImage && activeFile ? peekMediaUrl(activeFile.id, "thumb") : null;
  const displayUrl = previewUrl ?? thumbFallbackUrl;

  useEffect(() => {
    setZoomed(false);
    setRenaming(false);
  }, [activeId]);

  useEffect(() => {
    if (activeFile) {
      setDraftName(activeFile.name);
    }
  }, [activeFile?.name]);

  // Prefetch neighbor HD previews in the background so Next/Prev swipe is instant
  useEffect(() => {
    if (!activeFile) return;
    if (hasNext && files[index + 1]?.mediaKind === "image") {
      prefetchMedia(files[index + 1].id, "preview");
    }
    if (hasPrev && files[index - 1]?.mediaKind === "image") {
      prefetchMedia(files[index - 1].id, "preview");
    }
  }, [activeFile, files, hasNext, hasPrev, index]);

  useEffect(() => {
    if (!activeFile) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (renaming) {
        if (e.key === "Escape") {
          e.stopPropagation();
          setRenaming(false);
        }
        return;
      }
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowLeft" && hasPrev) onSelectId(files[index - 1].id);
      if (e.key === "ArrowRight" && hasNext) onSelectId(files[index + 1].id);
      if (e.key === "i" || e.key === "I") setInfoOpen((v) => !v);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeFile, files, hasNext, hasPrev, index, onClose, onSelectId, renaming]);

  const handleRenameSubmit = async () => {
    if (!activeFile) return;
    const trimmed = draftName.trim();
    if (!trimmed || trimmed === activeFile.name) {
      setRenaming(false);
      return;
    }
    try {
      await renameFile({ fileId: activeFile.id, name: trimmed });
      toast.success("Nama file diperbarui");
      setRenaming(false);
    } catch (err) {
      toast.error(getApiErrorMessage(err, "Gagal mengganti nama file"));
    }
  };

  const canWrite = activeFile ? canWriteFile(activeFile) : false;
  const canDelete = activeFile ? canDeleteFile(activeFile) : false;

  const mediaKindLabel = activeFile
    ? {
      image: "Foto",
      video: "Video",
      document: "Dokumen",
      other: "Berkas",
    }[activeFile.mediaKind]
    : "";

  return (
    <AnimatePresence>
      {activeFile && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18, ease: IOS_EASE }}
          className="fixed inset-0 z-50 flex flex-col bg-black/95 text-white"
        >
          {/* Top Glass Toolbar */}
          <div className="flex items-center justify-between gap-2 border-b border-white/10 bg-black/45 px-3 py-3 backdrop-blur-xl sm:px-5">
            <div className="flex min-w-0 flex-1 items-center gap-2.5">
              <button
                type="button"
                onClick={onClose}
                aria-label="Tutup"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20"
              >
                <X className="h-5 w-5" strokeWidth={1.75} />
              </button>

              {renaming ? (
                <div className="flex min-w-0 max-w-md flex-1 items-center gap-1.5">
                  <input
                    type="text"
                    autoFocus
                    value={draftName}
                    onChange={(e) => setDraftName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        void handleRenameSubmit();
                      }
                    }}
                    className="h-9 min-w-0 flex-1 rounded-xl border border-white/25 bg-white/10 px-3 text-sm text-white outline-none focus:border-[var(--accent)]"
                  />
                  <button
                    type="button"
                    disabled={isRenaming}
                    onClick={() => void handleRenameSubmit()}
                    aria-label="Simpan nama"
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--accent)] text-white"
                  >
                    <Check className="h-4 w-4" strokeWidth={2} />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDraftName(activeFile.name);
                      setRenaming(false);
                    }}
                    aria-label="Batal ubah nama"
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/10 text-white/80 hover:bg-white/20"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              ) : (
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-sm font-semibold">{activeFile.name}</span>
                    {canWrite && (
                      <button
                        type="button"
                        onClick={() => {
                          setDraftName(activeFile.name);
                          setRenaming(true);
                        }}
                        title="Ubah nama file"
                        className="rounded-lg p-1 text-white/60 transition-colors hover:bg-white/10 hover:text-white"
                      >
                        <PencilLine className="h-3.5 w-3.5" strokeWidth={1.6} />
                      </button>
                    )}
                  </div>
                  <div className="text-xs tabular-nums text-white/65">
                    {formatBytes(activeFile.sizeBytes)} •{" "}
                    {formatShortDate(activeFile.takenAt ?? activeFile.createdAt)}
                  </div>
                </div>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={() => setInfoOpen((v) => !v)}
                aria-label="Info detail"
                title="Info detail"
                className={`flex h-10 w-10 items-center justify-center rounded-full transition-colors ${
                  infoOpen
                    ? "bg-[var(--accent)] text-white"
                    : "bg-white/10 text-white hover:bg-white/20"
                }`}
              >
                <Info className="h-[18px] w-[18px]" strokeWidth={1.75} />
              </button>

              {activeFile.mediaKind === "image" && (
                <button
                  type="button"
                  onClick={() => setZoomed((z) => !z)}
                  aria-label="Perbesar"
                  className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10 transition-colors hover:bg-white/20"
                >
                  {zoomed ? (
                    <ZoomOut className="h-[18px] w-[18px]" strokeWidth={1.75} />
                  ) : (
                    <ZoomIn className="h-[18px] w-[18px]" strokeWidth={1.75} />
                  )}
                </button>
              )}

              {canDelete && (
                <button
                  type="button"
                  onClick={() => onDelete(activeFile)}
                  aria-label="Hapus"
                  className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-red-300 transition-colors hover:bg-red-500/30"
                >
                  <Trash2 className="h-[18px] w-[18px]" strokeWidth={1.75} />
                </button>
              )}

              <button
                type="button"
                onClick={() => onDownload(activeFile)}
                className="inline-flex h-10 items-center gap-2 rounded-full bg-[var(--accent)] px-4 text-sm font-semibold text-white transition-colors hover:bg-[var(--accent-hover)] active:scale-[0.97]"
              >
                <Download className="h-4 w-4" strokeWidth={1.75} />
                <span className="hidden sm:inline">Unduh HD</span>
              </button>
            </div>
          </div>

          {/* Stage + Optional Info Drawer */}
          <div className="relative flex flex-1 overflow-hidden">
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
                  className="absolute left-3 z-20 flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-black/50 text-white backdrop-blur-md transition-colors hover:bg-black/75"
                >
                  <ChevronLeft className="h-5 w-5" strokeWidth={1.75} />
                </button>
              )}

              {hasNext && (
                <button
                  type="button"
                  onClick={() => onSelectId(files[index + 1].id)}
                  aria-label="Berikutnya"
                  className="absolute right-3 z-20 flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-black/50 text-white backdrop-blur-md transition-colors hover:bg-black/75"
                >
                  <ChevronRight className="h-5 w-5" strokeWidth={1.75} />
                </button>
              )}

              {activeFile.mediaKind === "image" ? (
                <motion.div
                  key={activeFile.id}
                  initial={{ opacity: 0, scale: 0.98 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ duration: 0.2, ease: IOS_EASE }}
                  className={`relative flex max-h-full max-w-full items-center justify-center ${
                    zoomed ? "cursor-zoom-out overflow-auto" : "cursor-zoom-in"
                  }`}
                  onClick={() => setZoomed((z) => !z)}
                >
                  {!displayUrl ? (
                    <ThumbHashCanvas
                      hash={activeFile.thumbhash}
                      className="max-h-[82vh] max-w-[92vw] rounded-xl object-contain"
                    />
                  ) : (
                    <img
                      src={displayUrl}
                      alt={activeFile.name}
                      decoding="sync"
                      className={`rounded-xl object-contain transition-transform duration-200 ${
                        zoomed ? "max-h-none max-w-none scale-150" : "max-h-[82vh] max-w-[92vw]"
                      }`}
                    />
                  )}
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
                <div className="flex flex-col items-center gap-4 rounded-2xl border border-white/15 bg-white/10 p-8 text-center backdrop-blur-xl">
                  <FileText className="h-12 w-12 text-[var(--accent)]" strokeWidth={1.5} />
                  <div>
                    <p className="text-base font-semibold">{activeFile.name}</p>
                    <p className="mt-1 text-sm tabular-nums text-white/70">
                      {formatBytes(activeFile.sizeBytes)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onDownload(activeFile)}
                    className="inline-flex h-10 items-center gap-2 rounded-xl bg-[var(--accent)] px-5 text-sm font-semibold text-white"
                  >
                    <Download className="h-4 w-4" />
                    <span>Unduh file</span>
                  </button>
                </div>
              )}
            </div>

            {/* Info Metadata Drawer */}
            <AnimatePresence>
              {infoOpen && (
                <motion.aside
                  initial={{ x: 24, opacity: 0 }}
                  animate={{ x: 0, opacity: 1 }}
                  exit={{ x: 24, opacity: 0 }}
                  transition={{ duration: 0.2, ease: IOS_EASE }}
                  className="absolute inset-y-0 right-0 z-30 w-76 border-l border-white/10 bg-zinc-900/88 p-5 backdrop-blur-2xl sm:static"
                >
                  <div className="mb-4 flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-white">Informasi file</h3>
                    <button
                      type="button"
                      onClick={() => setInfoOpen(false)}
                      className="flex h-7 w-7 items-center justify-center rounded-full bg-white/10 text-white/75 hover:text-white"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  <dl className="space-y-3 text-xs">
                    <div>
                      <dt className="text-white/50">Nama</dt>
                      <dd className="mt-0.5 break-all font-medium text-white">
                        {activeFile.name}
                      </dd>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <dt className="text-white/50">Jenis</dt>
                        <dd className="mt-0.5 font-medium text-white">{mediaKindLabel}</dd>
                      </div>
                      <div>
                        <dt className="text-white/50">Ukuran</dt>
                        <dd className="mt-0.5 font-medium tabular-nums text-white">
                          {formatBytes(activeFile.sizeBytes)}
                        </dd>
                      </div>
                    </div>
                    {activeFile.width && activeFile.height && (
                      <div>
                        <dt className="text-white/50">Resolusi</dt>
                        <dd className="mt-0.5 font-medium tabular-nums text-white">
                          {activeFile.width} × {activeFile.height} px
                        </dd>
                      </div>
                    )}
                    <div>
                      <dt className="text-white/50">Format MIME</dt>
                      <dd className="mt-0.5 font-mono text-[11px] text-white/85">
                        {activeFile.mimeType}
                      </dd>
                    </div>
                    {!activeFile.folderId && (
                      <div>
                        <dt className="text-white/50">Visibilitas</dt>
                        <dd className="mt-0.5 font-medium text-white">
                          {activeFile.visibility === "public" ? "Publik" : "Pribadi"}
                        </dd>
                      </div>
                    )}
                    {activeFile.takenAt && (
                      <div>
                        <dt className="text-white/50">Tanggal diambil</dt>
                        <dd className="mt-0.5 font-medium tabular-nums text-white">
                          {formatShortDate(activeFile.takenAt)}
                        </dd>
                      </div>
                    )}
                    <div>
                      <dt className="text-white/50">Diunggah</dt>
                      <dd className="mt-0.5 font-medium tabular-nums text-white">
                        {formatShortDate(activeFile.createdAt)}
                      </dd>
                    </div>
                  </dl>
                </motion.aside>
              )}
            </AnimatePresence>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
