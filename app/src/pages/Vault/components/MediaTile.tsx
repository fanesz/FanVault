import type React from "react";
import { useState } from "react";
import { Check, File, FileText, Film } from "lucide-react";
import { ThumbHashCanvas } from "@components/ThumbHashCanvas";
import { useLongPress } from "@hooks/useLongPress";
import { buildMediaUrl, evictMedia, peekMediaUrl, useCachedMedia, type FileItem } from "@stores/index";
import { formatBytes, formatShortDate } from "@utils/format";

interface MediaTileProps {
  file: FileItem;
  selected: boolean;
  selectionMode: boolean;
  isCut?: boolean;
  isDragging?: boolean;
  canDrag?: boolean;
  viewMode?: "grid" | "list";
  tileSizePx?: number;
  onToggleSelect: (file: FileItem, shiftKey?: boolean) => void;
  onEnterSelectMode: (file: FileItem) => void;
  onOpen: (file: FileItem) => void;
  onPointerDragStart?: (e: React.PointerEvent, file: FileItem) => void;
  onContextMenu?: (e: React.MouseEvent, file: FileItem) => void;
}

export function MediaTile({
  file,
  selected,
  selectionMode,
  isCut = false,
  isDragging = false,
  canDrag = true,
  viewMode = "grid",
  tileSizePx,
  onToggleSelect,
  onEnterSelectMode,
  onOpen,
  onPointerDragStart,
  onContextMenu,
}: MediaTileProps) {
  const isVisual = file.mediaKind === "image" || file.mediaKind === "video";
  const useMicroThumb = viewMode === "grid" && tileSizePx != null && tileSizePx <= 82;
  const isDense = viewMode === "grid" && tileSizePx != null && tileSizePx < 78;
  const requestedTier = useMicroThumb ? "thumb_sm" : "thumb";

  const { url: primaryThumbUrl, status: thumbLoadStatus, isSyncHit } = useCachedMedia(
    isVisual ? file.id : null,
    requestedTier,
    file.thumbStatus
  );
  // Instant intermediate fallback from 160px micro-thumb while 400px thumb loads
  const microFallbackUrl =
    isVisual && !useMicroThumb && !primaryThumbUrl ? peekMediaUrl(file.id, "thumb_sm") : null;
  const [directFallbackFileId, setDirectFallbackFileId] = useState<string | null>(null);
  const useDirectFallback =
    isVisual &&
    file.thumbStatus !== "none" &&
    (directFallbackFileId === file.id || (thumbLoadStatus === "error" && !primaryThumbUrl && !microFallbackUrl));
  const thumbUrl = useDirectFallback
    ? buildMediaUrl(file.id, requestedTier)
    : (primaryThumbUrl ?? microFallbackUrl);
  const effectiveSyncHit = isSyncHit || Boolean(!primaryThumbUrl && microFallbackUrl);

  const [decodedUrl, setDecodedUrl] = useState<string | null>(null);
  const showVisualSlot = isVisual && (Boolean(thumbUrl) || file.thumbStatus === "pending");
  const isLoaded = Boolean(thumbUrl && (effectiveSyncHit || decodedUrl === thumbUrl));
  const dotIdx = file.name.lastIndexOf(".");
  const fileExtLabel =
    dotIdx > 0 && dotIdx < file.name.length - 1
      ? file.name.slice(dotIdx + 1).toUpperCase().slice(0, 5)
      : "";
  const docBadgeClass =
    fileExtLabel === "PDF"
      ? "bg-rose-500/15 text-rose-500"
      : fileExtLabel === "XLSX" || fileExtLabel === "XLS" || fileExtLabel === "CSV"
        ? "bg-emerald-500/15 text-emerald-500"
        : fileExtLabel === "DOCX" || fileExtLabel === "DOC"
          ? "bg-blue-500/15 text-blue-500"
          : fileExtLabel === "MP3" || fileExtLabel === "M4A" || fileExtLabel === "WAV"
            ? "bg-purple-500/15 text-purple-500"
            : "bg-[var(--accent-soft)] text-[var(--accent)]";

  const handleImgRef = (el: HTMLImageElement | null) => {
    if (el && thumbUrl && el.complete && el.naturalWidth > 0 && decodedUrl !== thumbUrl) {
      setDecodedUrl(thumbUrl);
    }
  };

  const handleImgError = () => {
    if (!useDirectFallback) {
      evictMedia([file.id]);
      setDirectFallbackFileId(file.id);
    }
  };

  const { handlers: longPressHandlers } = useLongPress({
    delayMs: 380,
    moveThresholdPx: 12,
    onLongPress: () => {
      if (!selectionMode) {
        onEnterSelectMode(file);
      } else {
        onToggleSelect(file, false);
      }
    },
    onClick: (e) => {
      if (selectionMode || e.shiftKey || e.ctrlKey || e.metaKey) {
        onToggleSelect(file, e.shiftKey);
      } else {
        onOpen(file);
      }
    },
  });

  const handlePointerDown = (e: React.PointerEvent) => {
    longPressHandlers.onPointerDown(e);
    if (canDrag && e.pointerType === "mouse" && e.button === 0) {
      onPointerDragStart?.(e, file);
    }
  };

  const stopBubble = (e: React.SyntheticEvent) => {
    e.stopPropagation();
  };

  const handleCheckboxClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!selectionMode) {
      onEnterSelectMode(file);
    } else {
      onToggleSelect(file, e.shiftKey);
    }
  };

  if (viewMode === "list") {
    return (
      <div
        draggable={false}
        style={{ WebkitTouchCallout: "none" }}
        {...longPressHandlers}
        onPointerDown={handlePointerDown}
        onContextMenu={(e) => onContextMenu?.(e, file)}
        className={`media-tile group flex select-none cursor-pointer items-center justify-between gap-3 rounded-2xl px-3 py-2.5 transition-colors ${
          selected
            ? "border border-[var(--accent)] bg-[var(--accent-soft)]"
            : "glass-card hover:border-[var(--border-strong)]"
        } ${isDragging ? "opacity-40 scale-[0.97]" : isCut ? "opacity-50" : ""}`}
      >
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <div className="relative h-11 w-11 shrink-0 overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--bg-elevated)]">
            {showVisualSlot ? (
              <>
                {!isLoaded && (
                  <ThumbHashCanvas
                    hash={file.thumbhash}
                    className="absolute inset-0 h-full w-full"
                  />
                )}
                {thumbUrl && (
                  <img
                    ref={handleImgRef}
                    src={thumbUrl}
                    alt={file.name}
                    decoding="async"
                    draggable={false}
                    onLoad={() => setDecodedUrl(thumbUrl)}
                    onError={handleImgError}
                    className={`relative h-full w-full object-cover ${
                      effectiveSyncHit ? "opacity-100" : "transition-opacity duration-150"
                    } ${isLoaded ? "opacity-100" : "opacity-0"}`}
                  />
                )}
              </>
            ) : (
              <div className="flex h-full w-full items-center justify-center text-[var(--accent)]">
                {file.mediaKind === "video" ? (
                  <Film className="h-5 w-5" strokeWidth={1.6} />
                ) : file.mediaKind === "document" ? (
                  <FileText className="h-5 w-5" strokeWidth={1.6} />
                ) : (
                  <File className="h-5 w-5" strokeWidth={1.6} />
                )}
              </div>
            )}
          </div>

          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium text-[var(--ink)]">{file.name}</p>
            <p className="mt-0.5 text-xs tabular-nums text-[var(--ink-muted)]">
              {file.mediaKind === "video" && !showVisualSlot ? "Video • " : ""}
              {formatBytes(file.sizeBytes)} •{" "}
              {formatShortDate(file.takenAt ?? file.createdAt)}
            </p>
          </div>
        </div>

        <button
          type="button"
          onPointerDown={stopBubble}
          onPointerUp={stopBubble}
          onClick={handleCheckboxClick}
          aria-label={`Pilih ${file.name}`}
          className={`h-8 w-8 shrink-0 items-center justify-center rounded-full transition-opacity ${
            selectionMode || selected
              ? "flex opacity-100"
              : "hidden opacity-0 group-hover:opacity-100 [@media(hover:hover)]:flex"
          }`}
        >
          <span
            className={`flex h-6 w-6 items-center justify-center rounded-full border transition-colors ${
              selected
                ? "border-[var(--accent)] bg-[var(--accent)] text-white"
                : "border-[var(--border-strong)] bg-[var(--bg-surface)] text-transparent"
            }`}
          >
            <Check className="h-3.5 w-3.5" strokeWidth={2.5} />
          </span>
        </button>
      </div>
    );
  }

  return (
    <div
      draggable={false}
      style={{ WebkitTouchCallout: "none" }}
      {...longPressHandlers}
      onPointerDown={handlePointerDown}
      onContextMenu={(e) => onContextMenu?.(e, file)}
      className={`media-tile group relative aspect-square select-none cursor-pointer overflow-hidden border bg-[var(--bg-surface)] transition-[transform,border-color,opacity] duration-150 ${
        isDense ? "rounded-lg" : "rounded-2xl"
      } ${
        selected
          ? "scale-[0.95] border-[var(--accent)] ring-2 ring-[var(--accent)]"
          : "border-[var(--glass-outer-border)] shadow-xs hover:border-[var(--border-strong)]"
      } ${isDragging ? "opacity-40 scale-[0.97]" : isCut ? "opacity-50" : ""}`}
    >
      {showVisualSlot ? (
        <>
          {!isLoaded && (
            <ThumbHashCanvas
              hash={file.thumbhash}
              className="absolute inset-0 h-full w-full"
            />
          )}
          {thumbLoadStatus === "pending" && !thumbUrl && (
            <div className="pointer-events-none absolute inset-0 animate-pulse bg-[var(--bg-subtle)]" />
          )}
          {thumbUrl && (
            <img
              ref={handleImgRef}
              src={thumbUrl}
              alt={file.name}
              decoding="async"
              draggable={false}
              onLoad={() => setDecodedUrl(thumbUrl)}
              onError={handleImgError}
              className={`relative h-full w-full object-cover ${
                effectiveSyncHit ? "opacity-100" : "transition-opacity duration-150"
              } ${isLoaded ? "opacity-100" : "opacity-0"}`}
            />
          )}
          <div
            className={`pointer-events-none absolute inset-0 ring-1 ring-inset ring-white/10 ${
              isDense ? "rounded-lg" : "rounded-2xl"
            }`}
          />
          {file.mediaKind === "video" &&
            (isDense ? (
              <div className="pointer-events-none absolute bottom-1 left-1 flex h-5 w-5 items-center justify-center rounded-md border border-white/15 bg-black/60 text-white backdrop-blur-sm">
                <Film className="h-3 w-3" strokeWidth={1.8} />
              </div>
            ) : (
              <div className="pointer-events-none absolute bottom-2 left-2 inline-flex items-center gap-1 rounded-full border border-white/15 bg-black/55 px-2 py-0.5 text-[11px] font-medium text-white backdrop-blur-md">
                <Film className="h-3 w-3" strokeWidth={1.6} />
                <span>Video</span>
              </div>
            ))}
        </>
      ) : isDense ? (
        <div className="glass-card flex h-full w-full flex-col items-center justify-center gap-1 p-1.5 text-center">
          <div className="flex h-7 w-7 items-center justify-center rounded-md bg-[var(--accent-soft)] text-[var(--accent)]">
            {file.mediaKind === "video" ? (
              <Film className="h-3.5 w-3.5" strokeWidth={1.7} />
            ) : file.mediaKind === "document" ? (
              <FileText className="h-3.5 w-3.5" strokeWidth={1.7} />
            ) : (
              <File className="h-3.5 w-3.5" strokeWidth={1.7} />
            )}
          </div>
          <p className="w-full truncate text-[10px] font-medium leading-tight text-[var(--ink)]">
            {file.name}
          </p>
        </div>
      ) : (
        <div className="glass-card flex h-full w-full flex-col items-center justify-between p-3 text-center">
          <div className="flex flex-1 flex-col items-center justify-center gap-1.5">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
              {file.mediaKind === "video" ? (
                <Film className="h-6 w-6" strokeWidth={1.6} />
              ) : file.mediaKind === "document" ? (
                <FileText className="h-6 w-6" strokeWidth={1.6} />
              ) : (
                <File className="h-6 w-6" strokeWidth={1.6} />
              )}
            </div>
            {file.mediaKind === "video" ? (
              <span className="inline-flex items-center rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10px] font-semibold text-[var(--accent)]">
                Video
              </span>
            ) : fileExtLabel ? (
              <span
                className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold tracking-wide ${docBadgeClass}`}
              >
                {fileExtLabel}
              </span>
            ) : null}
          </div>
          <div className="w-full">
            <p className="truncate text-xs font-medium text-[var(--ink)]">{file.name}</p>
            <p className="mt-0.5 text-[11px] tabular-nums text-[var(--ink-muted)]">
              {formatBytes(file.sizeBytes)}
            </p>
          </div>
        </div>
      )}

      {/* Selection check indicator (desktop hover only; mobile uses long-press to enter select mode) */}
      {(!isDense || selectionMode || selected) && (
        <button
          type="button"
          onPointerDown={stopBubble}
          onPointerUp={stopBubble}
          onClick={handleCheckboxClick}
          aria-label={`Pilih ${file.name}`}
          className={`absolute z-10 items-center justify-center rounded-full transition-opacity duration-150 ${
            isDense ? "right-1 top-1 h-6 w-6" : "right-1.5 top-1.5 h-8 w-8"
          } ${
            selected || selectionMode
              ? "flex opacity-100"
              : "hidden opacity-0 group-hover:opacity-100 [@media(hover:hover)]:flex"
          }`}
        >
          <span
            className={`flex items-center justify-center rounded-full border transition-colors ${
              isDense ? "h-5 w-5" : "h-6 w-6"
            } ${
              selected
                ? "border-[var(--accent)] bg-[var(--accent)] text-white shadow-xs"
                : "border-white/90 bg-black/40 text-transparent backdrop-blur-md"
            }`}
          >
            <Check className={isDense ? "h-3 w-3" : "h-3.5 w-3.5"} strokeWidth={2.75} />
          </span>
        </button>
      )}
    </div>
  );
}
