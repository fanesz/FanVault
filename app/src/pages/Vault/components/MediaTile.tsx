import type React from "react";
import { useState } from "react";
import { Check, FileText, Film, File } from "lucide-react";
import { ThumbHashCanvas } from "@components/ThumbHashCanvas";
import { useLongPress } from "@hooks/useLongPress";
import { buildMediaUrl, type FileItem } from "@stores/index";
import { formatBytes } from "@utils/format";
import { motion } from "motion/react";

interface MediaTileProps {
  file: FileItem;
  selected: boolean;
  selectionMode: boolean;
  onToggleSelect: (file: FileItem, shiftKey?: boolean) => void;
  onEnterSelectMode: (file: FileItem) => void;
  onOpen: (file: FileItem) => void;
}

export function MediaTile({
  file,
  selected,
  selectionMode,
  onToggleSelect,
  onEnterSelectMode,
  onOpen,
}: MediaTileProps) {
  const [thumbLoaded, setThumbLoaded] = useState(false);
  const [thumbFailed, setThumbFailed] = useState(false);

  const isVisual = file.mediaKind === "image" || file.mediaKind === "video";
  const showThumb = isVisual && !thumbFailed && file.thumbStatus !== "none";
  const thumbUrl = showThumb ? buildMediaUrl(file.id, "thumb") : null;

  const longPressHandlers = useLongPress({
    delayMs: 400,
    onLongPress: () => {
      if (!selectionMode) {
        onEnterSelectMode(file);
      } else {
        onToggleSelect(file, false);
      }
    },
    onClick: (e) => {
      if (selectionMode || e.shiftKey) {
        onToggleSelect(file, e.shiftKey);
      } else {
        onOpen(file);
      }
    },
  });

  const handleCheckboxClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    onToggleSelect(file, e.shiftKey);
  };

  return (
    <motion.div
      layoutId={`media-card-${file.id}`}
      {...longPressHandlers}
      animate={{ scale: selected ? 0.94 : 1 }}
      transition={{ type: "spring", stiffness: 460, damping: 32 }}
      className={`media-tile group relative aspect-square cursor-pointer overflow-hidden rounded-2xl border bg-[var(--bg-surface)] transition-shadow ${
        selected
          ? "border-[var(--accent)] ring-3 ring-[var(--accent)]"
          : "border-[var(--border)] hover:shadow-md"
      }`}
    >
      {isVisual && thumbUrl ? (
        <>
          <ThumbHashCanvas
            hash={file.thumbhash}
            className="absolute inset-0 h-full w-full"
          />
          <img
            src={thumbUrl}
            alt={file.name}
            loading="lazy"
            decoding="async"
            draggable={false}
            onLoad={() => setThumbLoaded(true)}
            onError={() => setThumbFailed(true)}
            className={`relative h-full w-full object-cover transition-opacity duration-200 ${
              thumbLoaded ? "opacity-100" : "opacity-0"
            }`}
          />
          {file.mediaKind === "video" && (
            <div className="pointer-events-none absolute bottom-2 left-2 inline-flex items-center gap-1 rounded-full bg-black/65 px-2 py-0.5 text-[11px] font-bold text-white backdrop-blur-xs">
              <Film className="h-3 w-3" />
              <span>Video</span>
            </div>
          )}
        </>
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-between bg-[var(--bg-elevated)] p-3 text-center">
          <div className="flex flex-1 items-center justify-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--bg-subtle)] text-[var(--accent)]">
              {file.mediaKind === "document" ? (
                <FileText className="h-6 w-6" />
              ) : (
                <File className="h-6 w-6" />
              )}
            </div>
          </div>
          <div className="w-full">
            <p className="truncate text-xs font-bold text-[var(--ink)]">{file.name}</p>
            <p className="mt-0.5 text-[11px] text-[var(--ink-muted)]">
              {formatBytes(file.sizeBytes)}
            </p>
          </div>
        </div>
      )}

      {/* Selection check indicator (always visible in selectionMode, hover on desktop) */}
      <button
        type="button"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={handleCheckboxClick}
        aria-label={`Pilih ${file.name}`}
        className={`absolute right-2 top-2 z-10 flex h-7 w-7 items-center justify-center rounded-full border transition-all ${
          selected
            ? "scale-100 border-[var(--accent)] bg-[var(--accent)] text-white shadow-sm"
            : selectionMode
              ? "scale-100 border-white/90 bg-black/35 text-transparent backdrop-blur-xs"
              : "scale-90 border-white/80 bg-black/30 text-transparent opacity-0 backdrop-blur-xs group-hover:scale-100 group-hover:opacity-100"
        }`}
      >
        <Check className="h-4 w-4 stroke-[3]" />
      </button>
    </motion.div>
  );
}
