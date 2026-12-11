import type React from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  Film,
  ImageOff,
  Info,
  Loader2,
  PencilLine,
  Pin,
  RefreshCw,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { toast } from "sonner";
import { useSWRConfig } from "swr";
import { FileMetadataList } from "@components/FileMetadataList";
import { ThumbHashCanvas } from "@components/ThumbHashCanvas";
import {
  buildMediaUrl,
  getApiErrorMessage,
  isBrowserRenderableOriginal,
  peekMediaUrl,
  prefetchMedia,
  useCachedMedia,
  useRenameFileMutation,
  vaultService,
  type FileItem,
  type VaultContentsResponse,
} from "@stores/index";
import { ensureFreshAccessToken } from "@stores/shared/client";
import { formatBytes, formatShortDate } from "@utils/format";
import { AnimatePresence, motion, useIsPresent } from "motion/react";
import { splitFileName } from "../../../utils/filename";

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

type SlideDirection = -1 | 0 | 1;
type VideoPlaybackMode = "original" | "stream" | "unsupported";

const IOS_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];
const MIN_ZOOM = 1;
const MAX_ZOOM = 40;
const WHEEL_ZOOM_FACTOR = 1.25;
const BUTTON_ZOOM_FACTOR = 1.35;
const DOUBLE_CLICK_ZOOM = 2.5;
const AUTO_ORIGINAL_MAX_BYTES = 40 * 1024 * 1024;
const AUTO_ORIGINAL_MAX_BYTES_MOBILE = 8 * 1024 * 1024;
const GESTURE_LOCK_PX = 10;
const SWIPE_NAV_THRESHOLD_PX = 56;
const SWIPE_FLICK_MIN_PX = 28;
const SWIPE_FLICK_VELOCITY = 0.35; // px/ms
const SWIPE_DISMISS_THRESHOLD_PX = 105;
const DOUBLE_TAP_MAX_DELAY_MS = 300;
const DOUBLE_TAP_MAX_DIST_PX = 36;
const SEEN_COOLDOWN_MS = 10 * 60 * 1000; // 10 minutes
const recentlySeenMap = new Map<string, number>();
const VIDEO_BLANK_CHECK_MS = 2000;

interface LightboxVideoPlayerProps {
  file: FileItem;
  onDownload: (file: FileItem) => void;
}

function LightboxVideoPlayer({ file, onDownload }: LightboxVideoPlayerProps) {
  const isPresent = useIsPresent();
  const [mode, setMode] = useState<VideoPlaybackMode>("original");
  const [transcoding, setTranscoding] = useState(false);
  const [loadingVideo, setLoadingVideo] = useState(true);
  const [errorReason, setErrorReason] = useState<string | null>(null);
  const [videoSrc, setVideoSrc] = useState<string | null>(null);
  const [attemptKey, setAttemptKey] = useState(0);

  const { url: thumbPosterUrl } = useCachedMedia(file.id, "thumb", file.thumbStatus);
  const posterUrl = thumbPosterUrl ?? peekMediaUrl(file.id, "thumb_sm");
  const showLoadingOverlay = !videoSrc || loadingVideo || (mode === "stream" && transcoding);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const blankCheckTimerRef = useRef<number | null>(null);
  const tokenRetriedRef = useRef(false);
  const usedTokenRef = useRef<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const clearBlankCheckTimer = useCallback(() => {
    if (blankCheckTimerRef.current !== null) {
      window.clearTimeout(blankCheckTimerRef.current);
      blankCheckTimerRef.current = null;
    }
  }, []);

  const releaseVideoElement = useCallback((el: HTMLVideoElement | null) => {
    if (!el) return;
    try {
      el.pause();
      el.removeAttribute("src");
      el.load();
    } catch {
      // ignore
    }
  }, []);

  const switchToStream = useCallback(() => {
    clearBlankCheckTimer();
    setMode((prev) => {
      if (prev !== "original") return prev;
      return "stream";
    });
    setTranscoding(true);
  }, [clearBlankCheckTimer]);

  const scheduleBlankVideoCheck = useCallback(
    (el: HTMLVideoElement) => {
      if (el.videoWidth > 0 && el.videoHeight > 0) {
        clearBlankCheckTimer();
        return;
      }
      if (blankCheckTimerRef.current !== null) return;
      blankCheckTimerRef.current = window.setTimeout(() => {
        blankCheckTimerRef.current = null;
        const currentEl = videoRef.current;
        if (!currentEl) return;
        if (currentEl.videoWidth === 0 && currentEl.videoHeight === 0) {
          switchToStream();
        }
      }, VIDEO_BLANK_CHECK_MS);
    },
    [clearBlankCheckTimer, switchToStream]
  );

  // Ensure access token is fresh before setting video src (fast path when fresh, async refresh when expiring)
  useEffect(() => {
    if (!isPresent || mode === "unsupported") {
      setVideoSrc(null);
      return;
    }

    let cancelled = false;
    setVideoSrc(null);
    setLoadingVideo(true);

    void ensureFreshAccessToken().then((freshToken) => {
      if (cancelled) return;
      usedTokenRef.current = freshToken;
      const tokenOpt = freshToken ? { token: freshToken } : undefined;
      const nextSrc =
        mode === "stream"
          ? buildMediaUrl(file.id, "stream", tokenOpt)
          : buildMediaUrl(file.id, "download", { inline: true, ...tokenOpt });
      setVideoSrc(nextSrc);
    });

    return () => {
      cancelled = true;
    };
  }, [file.id, mode, attemptKey, isPresent]);

  // Critical Android WebView cleanup: immediately abort Range connection & release hardware MediaCodec
  // on close, file switch (even during exit animation), mode switch, or retry.
  useEffect(() => {
    const el = videoRef.current;
    if (!isPresent) {
      clearBlankCheckTimer();
      releaseVideoElement(el);
      return;
    }
    return () => {
      clearBlankCheckTimer();
      releaseVideoElement(el);
    };
  }, [isPresent, videoSrc, mode, attemptKey, clearBlankCheckTimer, releaseVideoElement]);

  const handleRetry = () => {
    clearBlankCheckTimer();
    tokenRetriedRef.current = false;
    setMode("original");
    setTranscoding(false);
    setLoadingVideo(true);
    setErrorReason(null);
    setAttemptKey((k) => k + 1);
  };

  if (mode === "unsupported") {
    return (
      <div
        data-lightbox-media="true"
        className="flex max-w-sm flex-col items-center gap-4 rounded-2xl border border-white/15 bg-white/10 p-8 text-center backdrop-blur-xl"
      >
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-white/10 text-[var(--accent)]">
          <Film className="h-7 w-7" strokeWidth={1.6} />
        </div>
        <div>
          <p className="text-base font-semibold text-white">
            Video gagal diputar
          </p>
          <p className="mt-1.5 text-xs tabular-nums text-white/65">
            {file.name} • {formatBytes(file.sizeBytes)}
          </p>
          {errorReason && (
            <p className="mt-1 text-[11px] text-white/50">{errorReason}</p>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2.5">
          <button
            type="button"
            onClick={handleRetry}
            className="inline-flex h-10 items-center gap-2 rounded-xl border border-white/20 bg-white/10 px-4 text-sm font-semibold text-white transition-colors hover:bg-white/20 active:scale-[0.97]"
          >
            <RefreshCw className="h-4 w-4" strokeWidth={1.75} />
            <span>Coba lagi</span>
          </button>
          <button
            type="button"
            onClick={() => onDownload(file)}
            className="inline-flex h-10 items-center gap-2 rounded-xl bg-[var(--accent)] px-5 text-sm font-semibold text-white transition-colors hover:bg-[var(--accent-hover)] active:scale-[0.97]"
          >
            <Download className="h-4 w-4" strokeWidth={1.75} />
            <span>Unduh HD</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      data-lightbox-media="true"
      className={
        showLoadingOverlay
          ? "relative flex h-[min(52vh,340px)] w-[min(88vw,520px)] items-center justify-center overflow-hidden rounded-2xl bg-zinc-950 shadow-2xl ring-1 ring-white/10"
          : "relative inline-flex max-h-[82vh] max-w-[94vw] items-center justify-center overflow-hidden rounded-2xl bg-black shadow-2xl ring-1 ring-white/10"
      }
    >
      {videoSrc && (
        <video
          ref={videoRef}
          key={`${file.id}:${mode}:${attemptKey}`}
          src={videoSrc}
          poster={posterUrl ?? undefined}
          preload="metadata"
          controls={!showLoadingOverlay}
          autoPlay
          playsInline
          onLoadedData={() => {
            setLoadingVideo(false);
          }}
          onLoadedMetadata={() => {
            setLoadingVideo(false);
          }}
          onResize={(e) => {
            if (e.currentTarget.videoWidth > 0) {
              clearBlankCheckTimer();
              setLoadingVideo(false);
            }
          }}
          onPlaying={(e) => {
            setLoadingVideo(false);
            if (mode === "stream") {
              setTranscoding(false);
            } else if (mode === "original") {
              if (e.currentTarget.videoWidth > 0) {
                clearBlankCheckTimer();
              } else {
                scheduleBlankVideoCheck(e.currentTarget);
              }
            }
          }}
          onCanPlay={(e) => {
            setLoadingVideo(false);
            if (e.currentTarget.videoWidth > 0) {
              clearBlankCheckTimer();
            }
            if (mode === "stream") {
              setTranscoding(false);
            }
          }}
          onError={(e) => {
            clearBlankCheckTimer();
            const mediaErr = e.currentTarget.error;
            const reasonText =
              mediaErr?.code === 2
                ? "Koneksi ke server terputus saat memuat video"
                : mediaErr?.code === 3
                  ? "Codec video tidak dapat didekode perangkat"
                  : mediaErr?.code === 4
                    ? "Format atau sumber video tidak didukung / ditolak server"
                    : "Gagal memuat stream video";
            if (mode === "original") {
              if (!tokenRetriedRef.current) {
                tokenRetriedRef.current = true;
                void ensureFreshAccessToken().then((freshToken) => {
                  if (!mountedRef.current) return;
                  if (freshToken && freshToken !== usedTokenRef.current) {
                    setAttemptKey((k) => k + 1);
                  } else {
                    switchToStream();
                  }
                });
                return;
              }
              switchToStream();
            } else if (mode === "stream") {
              setErrorReason(reasonText);
              setMode("unsupported");
              setTranscoding(false);
              setLoadingVideo(false);
            }
          }}
          className={
            showLoadingOverlay
              ? "pointer-events-none absolute inset-0 h-full w-full opacity-0"
              : "block max-h-[82vh] max-w-[94vw] rounded-2xl bg-black opacity-100 transition-opacity duration-300"
          }
        />
      )}

      {showLoadingOverlay && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center overflow-hidden rounded-2xl bg-zinc-950">
          {posterUrl ? (
            <img
              src={posterUrl}
              alt=""
              aria-hidden="true"
              className="absolute inset-0 h-full w-full scale-105 object-cover opacity-45 blur-md"
            />
          ) : file.thumbhash ? (
            <ThumbHashCanvas
              hash={file.thumbhash}
              className="absolute inset-0 h-full w-full scale-105 object-cover opacity-55 blur-md"
            />
          ) : null}
          <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/35 to-black/50" />
          <div className="relative z-10 flex max-w-[85%] flex-col items-center justify-center gap-2 text-center">
            <div className="inline-flex items-center justify-center gap-2 rounded-full border border-white/15 bg-black/65 px-4 py-2 text-xs font-medium text-white shadow-xl backdrop-blur-xl sm:text-sm">
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[var(--accent)]" strokeWidth={2.2} />
              <span className="truncate">
                {mode === "stream" && transcoding
                  ? "Mengonversi video..."
                  : "Memuat video..."}
              </span>
            </div>
            <span className="text-[11px] font-medium tabular-nums text-white/65">
              {formatBytes(file.sizeBytes)}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

function AdjacentSlidePreview({
  file,
  side,
}: {
  file: FileItem;
  side: "prev" | "next";
}) {
  const isImage = file.mediaKind === "image";
  const isVideo = file.mediaKind === "video";
  const { url: previewUrl } = useCachedMedia(
    isImage ? file.id : null,
    "preview",
    file.thumbStatus
  );
  const { url: videoThumbUrl } = useCachedMedia(
    isVideo ? file.id : null,
    "thumb",
    file.thumbStatus
  );
  const imgUrl = isImage
    ? (peekMediaUrl(file.id, "original") ??
        previewUrl ??
        peekMediaUrl(file.id, "thumb") ??
        peekMediaUrl(file.id, "thumb_sm"))
    : isVideo
      ? (videoThumbUrl ?? peekMediaUrl(file.id, "thumb_sm"))
      : null;

  return (
    <div
      aria-hidden="true"
      style={{
        transform: side === "prev" ? "translateX(calc(-100% - 16px))" : "translateX(calc(100% + 16px))",
      }}
      className="pointer-events-none absolute inset-0 flex items-center justify-center"
    >
      {imgUrl ? (
        <div className="relative flex max-h-[82vh] max-w-[92vw] items-center justify-center">
          <img
            src={imgUrl}
            alt=""
            decoding="async"
            draggable={false}
            className="max-h-[82vh] max-w-[92vw] select-none rounded-xl object-contain"
          />
          {isVideo && (
            <div className="absolute flex h-14 w-14 items-center justify-center rounded-full border border-white/25 bg-black/55 text-white shadow-xl backdrop-blur-md">
              <Film className="h-6 w-6" strokeWidth={1.75} />
            </div>
          )}
        </div>
      ) : file.thumbhash ? (
        <ThumbHashCanvas
          hash={file.thumbhash}
          className="max-h-[82vh] max-w-[92vw] rounded-xl object-contain"
        />
      ) : (
        <div className="flex h-40 w-40 items-center justify-center rounded-2xl border border-white/10 bg-white/5 text-white/40">
          {isVideo ? (
            <Film className="h-10 w-10" strokeWidth={1.5} />
          ) : (
            <FileText className="h-10 w-10" strokeWidth={1.5} />
          )}
        </div>
      )}
    </div>
  );
}

const SLIDE_VARIANTS = {
  enter: (dir: SlideDirection) => ({
    x: dir === 0 ? 0 : `${dir * 22}%`,
    opacity: dir === 0 ? 1 : 0.72,
  }),
  center: {
    x: 0,
    opacity: 1,
  },
  exit: (dir: SlideDirection) => ({
    x: dir === 0 ? 0 : `${-dir * 22}%`,
    opacity: dir === 0 ? 1 : 0.4,
  }),
};

function isLightboxHistoryState(state: unknown): boolean {
  return Boolean(
    state &&
      typeof state === "object" &&
      (state as { fanvaultLightbox?: boolean }).fanvaultLightbox === true
  );
}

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
  const [zoom, setZoom] = useState(MIN_ZOOM);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [smoothTransform, setSmoothTransform] = useState(false);
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const [imgNatural, setImgNatural] = useState<{
    fileId: string;
    width: number;
    height: number;
  } | null>(null);

  const [slideDirection, setSlideDirection] = useState<SlideDirection>(0);
  const [swipeOffset, setSwipeOffset] = useState({ x: 0, y: 0 });
  const [isSwipeDragging, setIsSwipeDragging] = useState(false);

  const [infoOpen, setInfoOpen] = useState(false);
  const [infoPinned, setInfoPinned] = useState(false);

  const [renaming, setRenaming] = useState(false);
  const [draftStem, setDraftStem] = useState("");
  const [seenAtOverrides, setSeenAtOverrides] = useState<Record<string, number>>({});
  const [imageRetryState, setImageRetryState] = useState<{
    fileId: string;
    count: number;
    resetting: boolean;
  }>({ fileId: "", count: 0, resetting: false });
  const [failedImgState, setFailedImgState] = useState<{
    fileId: string;
    urls: string[];
  }>({ fileId: "", urls: [] });

  const stageRef = useRef<HTMLDivElement | null>(null);
  const renameInputRef = useRef<HTMLInputElement | null>(null);
  const lastMarkedFileIdRef = useRef<string | null>(null);
  const pendingSeenUpdatesRef = useRef<Map<string, number>>(new Map());

  const zoomRef = useRef(MIN_ZOOM);
  const panRef = useRef({ x: 0, y: 0 });
  const didDragRef = useRef(false);
  const backdropPointerDownRef = useRef(false);
  const suppressBackdropClickUntilRef = useRef(0);
  const suppressDoubleClickUntilRef = useRef(0);
  const swipeCommitTimerRef = useRef<number | null>(null);

  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    moved: boolean;
  } | null>(null);

  const hadMultiTouchRef = useRef(false);
  const pinchStateRef = useRef<{
    startDist: number;
    startMidX: number;
    startMidY: number;
    startZoom: number;
    startPan: { x: number; y: number };
  } | null>(null);
  const touchPanRef = useRef<{
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    moved: boolean;
  } | null>(null);
  const touchSwipeRef = useRef<{
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    startTime: number;
    axis: "x" | "y" | "y-up" | null;
    startedOnMedia: boolean;
  } | null>(null);
  const lastTapRef = useRef<{ time: number; x: number; y: number } | null>(null);

  const pushedHistoryRef = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const { mutate } = useSWRConfig();
  const { trigger: renameFile, isMutating: isRenaming } = useRenameFileMutation();

  const isOpen = activeId !== null;
  const isOpenRef = useRef(isOpen);
  isOpenRef.current = isOpen;
  const index = activeId ? files.findIndex((f) => f.id === activeId) : -1;
  const activeFile = index >= 0 ? files[index] : null;
  const activeFileId = activeFile?.id ?? null;
  const hasPrev = index > 0;
  const hasNext = index >= 0 && index < files.length - 1;
  const prevFile = hasPrev ? files[index - 1] : null;
  const nextFile = hasNext ? files[index + 1] : null;

  const isCompactViewport =
    typeof window !== "undefined" && window.innerWidth < 768;
  const autoOriginalMaxBytes = isCompactViewport
    ? AUTO_ORIGINAL_MAX_BYTES_MOBILE
    : AUTO_ORIGINAL_MAX_BYTES;
  const isImage = activeFile?.mediaKind === "image";
  const canLoadOriginal = Boolean(
    isImage && activeFile && isBrowserRenderableOriginal(activeFile.mimeType, activeFile.name)
  );
  const warmOriginalUrl =
    canLoadOriginal && activeFile ? peekMediaUrl(activeFile.id, "original") : null;
  const shouldLoadOriginal = Boolean(
    canLoadOriginal &&
      activeFile &&
      (activeFile.sizeBytes <= autoOriginalMaxBytes || zoom > 1.05 || Boolean(warmOriginalUrl))
  );

  const imageRetrying = Boolean(
    activeFile && imageRetryState.fileId === activeFile.id && imageRetryState.resetting
  );

  const { url: previewUrl, status: previewStatus } = useCachedMedia(
    isImage && activeFile && !imageRetrying ? activeFile.id : null,
    "preview",
    activeFile?.thumbStatus
  );
  const { url: originalUrl, status: originalStatus } = useCachedMedia(
    shouldLoadOriginal && activeFile && !imageRetrying ? activeFile.id : null,
    "original",
    "ready"
  );
  const thumbFallbackUrl =
    isImage && activeFile
      ? (peekMediaUrl(activeFile.id, "thumb") ?? peekMediaUrl(activeFile.id, "thumb_sm"))
      : null;
  const failedForActive =
    activeFile && failedImgState.fileId === activeFile.id ? failedImgState.urls : [];
  const usableOriginalUrl =
    originalUrl && !failedForActive.includes(originalUrl) ? originalUrl : null;
  const usablePreviewUrl =
    previewUrl && !failedForActive.includes(previewUrl) ? previewUrl : null;
  const usableThumbUrl =
    thumbFallbackUrl && !failedForActive.includes(thumbFallbackUrl) ? thumbFallbackUrl : null;
  const allFetchedFailed = Boolean(
    previewStatus === "error" && (!shouldLoadOriginal || originalStatus === "error")
  );
  // Last-resort direct <img> URL fallback (bypasses XHR/fetch blob completely if browser aborts XHR)
  const directPreviewUrl =
    isImage && activeFile && allFetchedFailed ? buildMediaUrl(activeFile.id, "preview") : null;
  const directOriginalUrl =
    isImage && activeFile && allFetchedFailed && canLoadOriginal
      ? buildMediaUrl(activeFile.id, "download", { inline: true })
      : null;
  const usableDirectPreviewUrl =
    directPreviewUrl && !failedForActive.includes(directPreviewUrl) ? directPreviewUrl : null;
  const usableDirectOriginalUrl =
    directOriginalUrl && !failedForActive.includes(directOriginalUrl) ? directOriginalUrl : null;
  const displayUrl =
    usableOriginalUrl ??
    usablePreviewUrl ??
    usableThumbUrl ??
    usableDirectPreviewUrl ??
    usableDirectOriginalUrl;
  const allRenderedFailed = Boolean(
    failedForActive.length > 0 &&
      !displayUrl &&
      previewStatus !== "loading" &&
      (!shouldLoadOriginal || originalStatus !== "loading")
  );
  const imageFailed = Boolean(
    isImage && activeFile && !imageRetrying && !displayUrl && (allFetchedFailed || allRenderedFailed)
  );

  const handleRetryImage = useCallback(() => {
    if (!activeFile) return;
    setFailedImgState({ fileId: activeFile.id, urls: [] });
    setImageRetryState((prev) => ({
      fileId: activeFile.id,
      count: prev.fileId === activeFile.id ? prev.count + 1 : 1,
      resetting: true,
    }));
  }, [activeFile]);

  useEffect(() => {
    if (!imageRetryState.resetting) return;
    let cancelled = false;
    void ensureFreshAccessToken()
      .catch(() => null)
      .finally(() => {
        if (!cancelled) {
          setImageRetryState((prev) => (prev.resetting ? { ...prev, resetting: false } : prev));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [imageRetryState.resetting, imageRetryState.count]);

  const { stem: activeStem, ext: activeExt } = activeFile
    ? splitFileName(activeFile.name)
    : { stem: "", ext: "" };

  const infoVisible = infoPinned || infoOpen;

  const toggleInfoOpen = useCallback(() => {
    if (infoPinned) {
      setInfoPinned(false);
      setInfoOpen(false);
    } else {
      setInfoOpen((v) => !v);
    }
  }, [infoPinned]);

  const closeInfoPanel = useCallback(() => {
    setInfoOpen(false);
    setInfoPinned(false);
  }, []);

  const applyTransform = useCallback(
    (nextZoom: number, nextPan: { x: number; y: number }, smooth: boolean) => {
      zoomRef.current = nextZoom;
      panRef.current = nextPan;
      setSmoothTransform(smooth);
      setZoom(nextZoom);
      setPan(nextPan);
    },
    []
  );

  const resetZoomAndPan = useCallback(
    (smooth = true) => {
      dragRef.current = null;
      setIsDragging(false);
      applyTransform(MIN_ZOOM, { x: 0, y: 0 }, smooth);
    },
    [applyTransform]
  );

  const zoomByFactor = useCallback(
    (factor: number, smooth: boolean, anchor?: { clientX: number; clientY: number }) => {
      const prevZoom = zoomRef.current;
      const rawNext = prevZoom * factor;
      const clamped = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, rawNext));
      const nextZoom = clamped <= 1.01 ? MIN_ZOOM : Number(clamped.toFixed(4));

      if (nextZoom <= MIN_ZOOM) {
        applyTransform(MIN_ZOOM, { x: 0, y: 0 }, smooth);
        return;
      }

      const prevPan = panRef.current;
      const ratio = nextZoom / prevZoom;
      if (anchor && stageRef.current) {
        const rect = stageRef.current.getBoundingClientRect();
        const cx = anchor.clientX - (rect.left + rect.width / 2);
        const cy = anchor.clientY - (rect.top + rect.height / 2);
        applyTransform(
          nextZoom,
          {
            x: cx - (cx - prevPan.x) * ratio,
            y: cy - (cy - prevPan.y) * ratio,
          },
          smooth
        );
      } else {
        applyTransform(
          nextZoom,
          {
            x: prevPan.x * ratio,
            y: prevPan.y * ratio,
          },
          smooth
        );
      }
    },
    [applyTransform]
  );

  const navigatePrev = useCallback(() => {
    if (!hasPrev) return;
    setSlideDirection(-1);
    onSelectId(files[index - 1].id);
  }, [files, hasPrev, index, onSelectId]);

  const navigateNext = useCallback(() => {
    if (!hasNext) return;
    setSlideDirection(1);
    onSelectId(files[index + 1].id);
  }, [files, hasNext, index, onSelectId]);

  const commitSwipeTo = useCallback(
    (direction: -1 | 1) => {
      const target = direction === -1 ? prevFile : nextFile;
      if (!target) {
        setIsSwipeDragging(false);
        setSwipeOffset({ x: 0, y: 0 });
        return;
      }

      if (swipeCommitTimerRef.current !== null) {
        window.clearTimeout(swipeCommitTimerRef.current);
        swipeCommitTimerRef.current = null;
      }

      const stageWidth = stageRef.current?.clientWidth || window.innerWidth || 360;
      const travelX = (stageWidth + 16) * (direction === -1 ? 1 : -1);

      // Smoothly glide the 3-slide track until the adjacent photo is dead-center
      setIsSwipeDragging(false);
      setSwipeOffset({ x: travelX, y: 0 });

      swipeCommitTimerRef.current = window.setTimeout(() => {
        swipeCommitTimerRef.current = null;
        // Disable transition on the exact frame we swap activeId so there is zero blink/jump
        setSlideDirection(0);
        setIsSwipeDragging(true);
        setSwipeOffset({ x: 0, y: 0 });
        onSelectId(target.id);
        window.requestAnimationFrame(() => {
          setIsSwipeDragging(false);
        });
      }, 215);
    },
    [nextFile, onSelectId, prevFile]
  );

  const commitSwipeToRef = useRef(commitSwipeTo);
  commitSwipeToRef.current = commitSwipeTo;

  useEffect(() => {
    return () => {
      if (swipeCommitTimerRef.current !== null) {
        window.clearTimeout(swipeCommitTimerRef.current);
        swipeCommitTimerRef.current = null;
      }
    };
  }, []);

  const requestClose = useCallback(() => {
    if (pushedHistoryRef.current) {
      pushedHistoryRef.current = false;
      if (isLightboxHistoryState(window.history.state)) {
        window.history.back();
      }
    }
    onCloseRef.current();
  }, []);

  // Keep gesture callback refs fresh so native touch listeners stay attached cleanly
  const isImageRef = useRef(isImage);
  isImageRef.current = isImage;
  const hasPrevRef = useRef(hasPrev);
  hasPrevRef.current = hasPrev;
  const hasNextRef = useRef(hasNext);
  hasNextRef.current = hasNext;
  const navigatePrevRef = useRef(navigatePrev);
  navigatePrevRef.current = navigatePrev;
  const navigateNextRef = useRef(navigateNext);
  navigateNextRef.current = navigateNext;
  const requestCloseRef = useRef(requestClose);
  requestCloseRef.current = requestClose;
  const applyTransformRef = useRef(applyTransform);
  applyTransformRef.current = applyTransform;
  const resetZoomAndPanRef = useRef(resetZoomAndPan);
  resetZoomAndPanRef.current = resetZoomAndPan;
  const zoomByFactorRef = useRef(zoomByFactor);
  zoomByFactorRef.current = zoomByFactor;

  // Synthetic history entry so Back closes Lightbox instead of leaving the folder route
  useEffect(() => {
    if (isOpen) {
      // Guard against the ghost `click` event synthesized right after `pointerup` on a grid tile
      // (otherwise tapping a tile near the top/bottom edge lands on the newly-mounted backdrop
      // and immediately closes Lightbox).
      backdropPointerDownRef.current = false;
      suppressBackdropClickUntilRef.current = Date.now() + 450;

      if (!pushedHistoryRef.current) {
        window.history.pushState({ fanvaultLightbox: true }, "");
        pushedHistoryRef.current = true;
      }

      const prevOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";

      const onPopState = () => {
        if (!pushedHistoryRef.current) return;
        pushedHistoryRef.current = false;
        onCloseRef.current();
      };

      window.addEventListener("popstate", onPopState);
      return () => {
        window.removeEventListener("popstate", onPopState);
        document.body.style.overflow = prevOverflow;
      };
    }

    setInfoOpen(false);
    setSlideDirection(0);
    setSwipeOffset({ x: 0, y: 0 });
    setIsSwipeDragging(false);

    if (pushedHistoryRef.current) {
      pushedHistoryRef.current = false;
      if (isLightboxHistoryState(window.history.state)) {
        window.history.back();
      }
    }
    return undefined;
  }, [isOpen]);

  // Reset zoom, pan, swipe offsets, and inline rename whenever active file changes
  useEffect(() => {
    resetZoomAndPan(false);
    setRenaming(false);
    setSwipeOffset({ x: 0, y: 0 });
    setIsSwipeDragging(false);
    hadMultiTouchRef.current = false;
    pinchStateRef.current = null;
    touchPanRef.current = null;
    touchSwipeRef.current = null;
    lastTapRef.current = null;
  }, [activeId, resetZoomAndPan]);

  const flushSeenUpdates = useCallback(() => {
    if (pendingSeenUpdatesRef.current.size === 0) return;
    const updates = new Map(pendingSeenUpdatesRef.current);
    pendingSeenUpdatesRef.current.clear();

    void mutate(
      (key) => Array.isArray(key) && key[0] === "vault" && key[1] === "contents",
      (current?: VaultContentsResponse) => {
        if (!current) return current;
        let changed = false;
        const nextFiles = current.files.map((f) => {
          const seenAt = updates.get(f.id);
          if (seenAt !== undefined && f.lastSeenAt !== seenAt) {
            changed = true;
            return { ...f, lastSeenAt: seenAt };
          }
          return f;
        });
        return changed ? { ...current, files: nextFiles } : current;
      },
      { revalidate: false }
    );
  }, [mutate]);

  const activeFileLastSeenAtRef = useRef<number | null>(null);
  activeFileLastSeenAtRef.current = activeFile?.lastSeenAt ?? null;

  // Record lastSeenAt whenever a file opens in Lightbox (throttled per file for 10m)
  useEffect(() => {
    if (!activeFileId) {
      lastMarkedFileIdRef.current = null;
      flushSeenUpdates();
      return;
    }
    if (lastMarkedFileIdRef.current === activeFileId) return;
    lastMarkedFileIdRef.current = activeFileId;

    const now = Date.now();
    const recentCached = recentlySeenMap.get(activeFileId) ?? 0;
    const fileLastSeen = activeFileLastSeenAtRef.current ?? 0;
    if (now - recentCached < SEEN_COOLDOWN_MS || now - fileLastSeen < SEEN_COOLDOWN_MS) {
      return;
    }
    recentlySeenMap.set(activeFileId, now);

    void vaultService
      .markFileSeen(activeFileId)
      .then((res) => {
        const ts = typeof res?.lastSeenAt === "number" ? res.lastSeenAt : Date.now();
        recentlySeenMap.set(activeFileId, ts);
        pendingSeenUpdatesRef.current.set(activeFileId, ts);
        setSeenAtOverrides((prev) => ({ ...prev, [activeFileId]: ts }));
        if (!isOpenRef.current) {
          flushSeenUpdates();
        }
      })
      .catch(() => {
        // Ignore transient tracking failures so viewing is never interrupted
      });
  }, [activeFileId, flushSeenUpdates]);

  useEffect(() => {
    return () => {
      flushSeenUpdates();
    };
  }, [flushSeenUpdates]);

  useEffect(() => {
    if (activeFile) {
      setDraftStem(splitFileName(activeFile.name).stem);
    }
  }, [activeFile?.name]);

  const hasActiveFile = Boolean(activeFile);

  // Track stage box size via ResizeObserver for crisp native-pixel zoom layout
  useEffect(() => {
    const stageEl = stageRef.current;
    if (!hasActiveFile || !stageEl) return;

    const updateSize = () => {
      const width = stageEl.clientWidth;
      const height = stageEl.clientHeight;
      setStageSize((prev) =>
        prev.width === width && prev.height === height ? prev : { width, height }
      );
    };

    updateSize();

    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", updateSize);
      return () => window.removeEventListener("resize", updateSize);
    }

    const observer = new ResizeObserver(() => {
      updateSize();
    });
    observer.observe(stageEl);
    return () => observer.disconnect();
  }, [hasActiveFile]);

  // Non-passive wheel listener on the stage so scroll-wheel zooms smoothly without scrolling the page
  useEffect(() => {
    const stageEl = stageRef.current;
    if (!activeFile || !stageEl) return;

    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (!isImage || e.deltaY === 0) return;

      const step = Math.min(2, Math.max(0.35, Math.abs(e.deltaY) / 100));
      const factor = Math.pow(WHEEL_ZOOM_FACTOR, step);
      zoomByFactor(e.deltaY < 0 ? factor : 1 / factor, false, {
        clientX: e.clientX,
        clientY: e.clientY,
      });
    };

    stageEl.addEventListener("wheel", handleWheel, { passive: false });
    return () => stageEl.removeEventListener("wheel", handleWheel);
  }, [activeFile, isImage, zoomByFactor]);

  // Rock-solid multi-touch gesture system: 2-finger pinch-to-zoom, 1-finger pan when zoomed,
  // double-tap zoom toggle, and axis-locked horizontal swipe / downward dismiss (never on pinch!)
  useEffect(() => {
    const stageEl = stageRef.current;
    if (!hasActiveFile || !stageEl) return;

    const initPinch = (touches: TouchList) => {
      const t0 = touches[0];
      const t1 = touches[1];
      const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
      const midX = (t0.clientX + t1.clientX) / 2;
      const midY = (t0.clientY + t1.clientY) / 2;
      pinchStateRef.current = {
        startDist: Math.max(10, dist),
        startMidX: midX,
        startMidY: midY,
        startZoom: zoomRef.current,
        startPan: { ...panRef.current },
      };
    };

    const handleTouchStart = (e: TouchEvent) => {
      const target = e.target as HTMLElement | null;

      // Immediately enter safe multi-touch mode when 2+ fingers touch the stage
      if (e.touches.length >= 2) {
        hadMultiTouchRef.current = true;
        didDragRef.current = true;
        touchSwipeRef.current = null;
        touchPanRef.current = null;
        lastTapRef.current = null;
        setIsSwipeDragging(false);
        setSwipeOffset({ x: 0, y: 0 });
        if (e.touches.length === 2 && isImageRef.current) {
          initPinch(e.touches);
        }
        return;
      }

      if (e.touches.length !== 1) return;
      if (target?.closest("button, a, input, video")) return;

      const touch = e.touches[0];

      // If still inside a multi-touch session, never start a swipe/dismiss
      if (hadMultiTouchRef.current) {
        if (isImageRef.current && zoomRef.current > 1.01) {
          touchPanRef.current = {
            startX: touch.clientX,
            startY: touch.clientY,
            originX: panRef.current.x,
            originY: panRef.current.y,
            moved: false,
          };
        }
        return;
      }

      if (isImageRef.current && zoomRef.current > 1.01) {
        touchPanRef.current = {
          startX: touch.clientX,
          startY: touch.clientY,
          originX: panRef.current.x,
          originY: panRef.current.y,
          moved: false,
        };
        touchSwipeRef.current = {
          startX: touch.clientX,
          startY: touch.clientY,
          lastX: touch.clientX,
          lastY: touch.clientY,
          startTime: Date.now(),
          axis: null,
          startedOnMedia: Boolean(target?.closest("[data-lightbox-media]")),
        };
        return;
      }

      touchSwipeRef.current = {
        startX: touch.clientX,
        startY: touch.clientY,
        lastX: touch.clientX,
        lastY: touch.clientY,
        startTime: Date.now(),
        axis: null,
        startedOnMedia: Boolean(target?.closest("[data-lightbox-media]")),
      };
    };

    const handleTouchMove = (e: TouchEvent) => {
      // 2-finger pinch-to-zoom anchored to midpoint
      if (e.touches.length === 2) {
        e.preventDefault();
        if (!hadMultiTouchRef.current) {
          hadMultiTouchRef.current = true;
          didDragRef.current = true;
          touchSwipeRef.current = null;
          touchPanRef.current = null;
          lastTapRef.current = null;
          setIsSwipeDragging(false);
          setSwipeOffset({ x: 0, y: 0 });
        }

        if (!isImageRef.current) return;
        if (!pinchStateRef.current) {
          initPinch(e.touches);
        }
        const ps = pinchStateRef.current;
        if (!ps) return;

        const t0 = e.touches[0];
        const t1 = e.touches[1];
        const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
        const midX = (t0.clientX + t1.clientX) / 2;
        const midY = (t0.clientY + t1.clientY) / 2;

        const rawZoom = ps.startZoom * (dist / ps.startDist);
        const clamped = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, rawZoom));
        const nextZoom = clamped <= 1.01 ? MIN_ZOOM : Number(clamped.toFixed(4));

        if (nextZoom <= MIN_ZOOM) {
          applyTransformRef.current(MIN_ZOOM, { x: 0, y: 0 }, false);
          return;
        }

        const rect = stageEl.getBoundingClientRect();
        const stageCx = rect.left + rect.width / 2;
        const stageCy = rect.top + rect.height / 2;
        const startCx = ps.startMidX - stageCx;
        const startCy = ps.startMidY - stageCy;
        const curCx = midX - stageCx;
        const curCy = midY - stageCy;
        const ratio = nextZoom / ps.startZoom;

        applyTransformRef.current(
          nextZoom,
          {
            x: curCx - (startCx - ps.startPan.x) * ratio,
            y: curCy - (startCy - ps.startPan.y) * ratio,
          },
          false
        );
        return;
      }

      if (e.touches.length > 2) {
        e.preventDefault();
        hadMultiTouchRef.current = true;
        return;
      }

      if (e.touches.length !== 1) return;
      const touch = e.touches[0];

      // 1-finger pan when zoomed in (including smooth continuation after releasing 1 finger of a pinch)
      const tp = touchPanRef.current;
      if (tp && isImageRef.current && zoomRef.current > 1.01) {
        e.preventDefault();
        const dx = touch.clientX - tp.startX;
        const dy = touch.clientY - tp.startY;
        if (Math.hypot(dx, dy) > 4) {
          tp.moved = true;
          didDragRef.current = true;
        }
        const nextPan = {
          x: tp.originX + dx,
          y: tp.originY + dy,
        };
        panRef.current = nextPan;
        setSmoothTransform(false);
        setPan(nextPan);
        return;
      }

      // Safe mode after a pinch: never allow swipe-to-dismiss or swipe-nav until all fingers leave
      if (hadMultiTouchRef.current) {
        e.preventDefault();
        return;
      }

      // 1-finger swipe navigation or downward dismiss when at 1x zoom
      const sw = touchSwipeRef.current;
      if (!sw || zoomRef.current > 1.01) return;

      const dx = touch.clientX - sw.startX;
      const dy = touch.clientY - sw.startY;
      sw.lastX = touch.clientX;
      sw.lastY = touch.clientY;

      if (!sw.axis) {
        if (Math.hypot(dx, dy) < GESTURE_LOCK_PX) return;
        if (Math.abs(dx) >= Math.abs(dy)) {
          sw.axis = "x";
        } else if (dy > 0) {
          sw.axis = "y";
        } else {
          sw.axis = "y-up";
        }
      }

      if (sw.axis === "x") {
        e.preventDefault();
        didDragRef.current = true;
        const atEdge = (dx > 0 && !hasPrevRef.current) || (dx < 0 && !hasNextRef.current);
        const dampedX = atEdge ? dx * 0.28 : dx;
        setIsSwipeDragging(true);
        setSwipeOffset({ x: dampedX, y: 0 });
      } else if (sw.axis === "y") {
        e.preventDefault();
        didDragRef.current = true;
        setIsSwipeDragging(true);
        setSwipeOffset({ x: 0, y: Math.max(0, dy) });
      }
    };

    const handleTouchEndOrCancel = (e: TouchEvent) => {
      // Transitioning from 2 fingers down to 1 finger while pinching
      if (e.touches.length === 1 && hadMultiTouchRef.current) {
        pinchStateRef.current = null;
        if (isImageRef.current && zoomRef.current > 1.01) {
          const remaining = e.touches[0];
          touchPanRef.current = {
            startX: remaining.clientX,
            startY: remaining.clientY,
            originX: panRef.current.x,
            originY: panRef.current.y,
            moved: true,
          };
        } else {
          touchPanRef.current = null;
        }
        return;
      }

      if (e.touches.length > 0) return;

      // All fingers have left the screen
      const wasMultiTouch = hadMultiTouchRef.current;
      const tp = touchPanRef.current;
      const sw = touchSwipeRef.current;

      pinchStateRef.current = null;
      touchPanRef.current = null;
      touchSwipeRef.current = null;
      hadMultiTouchRef.current = false;

      if (wasMultiTouch) {
        suppressBackdropClickUntilRef.current = Date.now() + 260;
        didDragRef.current = false;
        setIsSwipeDragging(false);
        setSwipeOffset({ x: 0, y: 0 });
        if (zoomRef.current <= 1.01) {
          applyTransformRef.current(MIN_ZOOM, { x: 0, y: 0 }, true);
        }
        return;
      }

      if (tp && tp.moved) {
        suppressBackdropClickUntilRef.current = Date.now() + 220;
        didDragRef.current = false;
        return;
      }

      // Check double-tap on touch image (when barely moved and quick)
      if (
        e.type === "touchend" &&
        sw &&
        sw.startedOnMedia &&
        isImageRef.current &&
        !sw.axis &&
        e.changedTouches.length > 0
      ) {
        const ct = e.changedTouches[0];
        const moveDist = Math.hypot(ct.clientX - sw.startX, ct.clientY - sw.startY);
        const duration = Date.now() - sw.startTime;
        if (moveDist < 12 && duration < 280) {
          const now = Date.now();
          const prevTap = lastTapRef.current;
          if (
            prevTap &&
            now - prevTap.time <= DOUBLE_TAP_MAX_DELAY_MS &&
            Math.hypot(ct.clientX - prevTap.x, ct.clientY - prevTap.y) <= DOUBLE_TAP_MAX_DIST_PX
          ) {
            lastTapRef.current = null;
            suppressDoubleClickUntilRef.current = now + 400;
            suppressBackdropClickUntilRef.current = now + 400;
            if (zoomRef.current > 1.01) {
              resetZoomAndPanRef.current(true);
            } else {
              zoomByFactorRef.current(DOUBLE_CLICK_ZOOM / zoomRef.current, true, {
                clientX: ct.clientX,
                clientY: ct.clientY,
              });
            }
            return;
          }
          lastTapRef.current = { time: now, x: ct.clientX, y: ct.clientY };
        }
      }

      // Resolve single-finger swipe navigation or vertical dismiss
      if (sw && sw.axis && zoomRef.current <= 1.01) {
        const dx = sw.lastX - sw.startX;
        const dy = sw.lastY - sw.startY;
        const dt = Math.max(1, Date.now() - sw.startTime);
        const vx = dx / dt;

        suppressBackdropClickUntilRef.current = Date.now() + 240;
        didDragRef.current = false;

        if (e.type === "touchcancel") {
          setIsSwipeDragging(false);
          setSwipeOffset({ x: 0, y: 0 });
          return;
        }

        if (sw.axis === "x") {
          const goPrev =
            (dx > SWIPE_NAV_THRESHOLD_PX ||
              (dx > SWIPE_FLICK_MIN_PX && vx > SWIPE_FLICK_VELOCITY)) &&
            hasPrevRef.current;
          const goNext =
            (dx < -SWIPE_NAV_THRESHOLD_PX ||
              (dx < -SWIPE_FLICK_MIN_PX && vx < -SWIPE_FLICK_VELOCITY)) &&
            hasNextRef.current;
          if (goPrev) {
            commitSwipeToRef.current(-1);
          } else if (goNext) {
            commitSwipeToRef.current(1);
          } else {
            setIsSwipeDragging(false);
            setSwipeOffset({ x: 0, y: 0 });
          }
        } else if (sw.axis === "y" && dy > SWIPE_DISMISS_THRESHOLD_PX) {
          setIsSwipeDragging(false);
          setSwipeOffset({ x: 0, y: 0 });
          requestCloseRef.current();
        } else {
          setIsSwipeDragging(false);
          setSwipeOffset({ x: 0, y: 0 });
        }
      } else {
        setIsSwipeDragging(false);
        setSwipeOffset({ x: 0, y: 0 });
      }
    };

    stageEl.addEventListener("touchstart", handleTouchStart, { passive: true });
    stageEl.addEventListener("touchmove", handleTouchMove, { passive: false });
    stageEl.addEventListener("touchend", handleTouchEndOrCancel, { passive: true });
    stageEl.addEventListener("touchcancel", handleTouchEndOrCancel, { passive: true });

    return () => {
      stageEl.removeEventListener("touchstart", handleTouchStart);
      stageEl.removeEventListener("touchmove", handleTouchMove);
      stageEl.removeEventListener("touchend", handleTouchEndOrCancel);
      stageEl.removeEventListener("touchcancel", handleTouchEndOrCancel);
    };
  }, [hasActiveFile]);

  // Prefetch neighbor HD previews (+/- 2) in the background so rapid swiping feels like a local gallery
  useEffect(() => {
    if (!activeFile) return;
    const neighborOffsets = [1, -1, 2, -2];
    for (const offset of neighborOffsets) {
      const candidate = files[index + offset];
      if (!candidate) continue;
      if (candidate.mediaKind === "image") {
        prefetchMedia(candidate.id, "preview");
      } else if (candidate.mediaKind === "video" && Math.abs(offset) === 1) {
        prefetchMedia(candidate.id, "thumb");
      }
    }
  }, [activeFile, files, index]);

  useEffect(() => {
    if (!activeFile) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (renaming) {
        if (e.key === "Escape") {
          e.stopPropagation();
          setDraftStem(activeStem);
          setRenaming(false);
        }
        return;
      }
      if (e.key === "Escape") requestClose();
      if (e.key === "ArrowLeft" && hasPrev) navigatePrev();
      if (e.key === "ArrowRight" && hasNext) navigateNext();
      if (e.key === "i" || e.key === "I") toggleInfoOpen();
      if (isImage) {
        if (e.key === "+" || e.key === "=") zoomByFactor(BUTTON_ZOOM_FACTOR, true);
        if (e.key === "-" || e.key === "_") zoomByFactor(1 / BUTTON_ZOOM_FACTOR, true);
        if (e.key === "0") resetZoomAndPan(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    activeFile,
    activeStem,
    hasNext,
    hasPrev,
    isImage,
    navigateNext,
    navigatePrev,
    renaming,
    requestClose,
    resetZoomAndPan,
    toggleInfoOpen,
    zoomByFactor,
  ]);

  const startRename = () => {
    if (!activeFile) return;
    setDraftStem(activeStem);
    setRenaming(true);
    window.requestAnimationFrame(() => {
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    });
  };

  const handleRenameSubmit = async () => {
    if (!activeFile) return;
    const trimmedStem = draftStem.trim();
    if (!trimmedStem) {
      toast.error("Nama file wajib diisi");
      return;
    }
    const nextName = `${trimmedStem}${activeExt}`;
    if (nextName === activeFile.name) {
      setRenaming(false);
      return;
    }
    try {
      await renameFile({ fileId: activeFile.id, name: nextName });
      toast.success("Nama file diperbarui");
      setRenaming(false);
    } catch (err) {
      toast.error(getApiErrorMessage(err, "Gagal mengganti nama file"));
    }
  };

  const handleImageDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!isImage) return;
    if (Date.now() < suppressDoubleClickUntilRef.current) return;
    const target = e.target as HTMLElement | null;
    if (!target?.closest("[data-lightbox-media]")) return;
    if (zoomRef.current > 1.01) {
      resetZoomAndPan(true);
    } else {
      zoomByFactor(DOUBLE_CLICK_ZOOM / zoomRef.current, true, {
        clientX: e.clientX,
        clientY: e.clientY,
      });
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "touch") return;
    if (!isImage || zoomRef.current <= MIN_ZOOM || e.button !== 0) return;
    e.preventDefault();
    didDragRef.current = false;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originX: panRef.current.x,
      originY: panRef.current.y,
      moved: false,
    };
    setSmoothTransform(false);
    setIsDragging(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (Math.hypot(dx, dy) > 4) {
      drag.moved = true;
      didDragRef.current = true;
    }
    const nextPan = {
      x: drag.originX + dx,
      y: drag.originY + dy,
    };
    panRef.current = nextPan;
    setPan(nextPan);
  };

  const handlePointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (drag.moved) {
      suppressBackdropClickUntilRef.current = Date.now() + 200;
    }
    didDragRef.current = false;
    dragRef.current = null;
    setIsDragging(false);
  };

  const handleStagePointerDownCapture = (e: React.PointerEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    backdropPointerDownRef.current = Boolean(
      target && !target.closest("[data-lightbox-media], button, a, input, video")
    );
  };

  const handleStageBackdropClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const startedOnBackdrop = backdropPointerDownRef.current;
    backdropPointerDownRef.current = false;
    if (renaming) return;
    if (!startedOnBackdrop || didDragRef.current || Date.now() < suppressBackdropClickUntilRef.current) {
      didDragRef.current = false;
      return;
    }
    const target = e.target as HTMLElement | null;
    if (!target) return;
    if (target.closest("[data-lightbox-media], button, a, input, video")) {
      return;
    }
    requestClose();
  };

  const canWrite = activeFile ? canWriteFile(activeFile) : false;
  const canDelete = activeFile ? canDeleteFile(activeFile) : false;

  const zoomPercent = Math.round(zoom * 100);
  const effectiveLastSeenAt = activeFile
    ? (seenAtOverrides[activeFile.id] ?? activeFile.lastSeenAt ?? null)
    : null;

  const backdropAlpha =
    swipeOffset.y > 0 ? Math.max(0.35, 1 - swipeOffset.y / 380) : 1;

  const activeImgNatural =
    activeFile && imgNatural?.fileId === activeFile.id ? imgNatural : null;
  const aspectW = activeImgNatural?.width || activeFile?.width || 0;
  const aspectH = activeImgNatural?.height || activeFile?.height || 0;

  let baseW = 0;
  let baseH = 0;
  if (isImage && stageSize.width > 0 && stageSize.height > 0 && aspectW > 0 && aspectH > 0) {
    const maxW = stageSize.width * 0.92;
    const maxH = stageSize.height * 0.88;
    const trueMaxEdge = Math.max(
      activeFile?.width ?? 0,
      activeFile?.height ?? 0,
      activeImgNatural?.width ?? 0,
      activeImgNatural?.height ?? 0
    );
    const trueW = aspectW >= aspectH ? trueMaxEdge : trueMaxEdge * (aspectW / aspectH);
    const trueH = aspectH >= aspectW ? trueMaxEdge : trueMaxEdge * (aspectH / aspectW);
    const fitScale = Math.min(1, maxW / trueW, maxH / trueH);
    baseW = trueW * fitScale;
    baseH = trueH * fitScale;
  }

  const hasMeasuredBase = baseW > 0 && baseH > 0;
  const imgStyle: React.CSSProperties = hasMeasuredBase
    ? {
      width: Math.round(baseW * zoom),
      height: Math.round(baseH * zoom),
      maxWidth: "none",
      maxHeight: "none",
      flexShrink: 0,
      transform: `translate3d(${pan.x}px, ${pan.y}px, 0)`,
      transition: smoothTransform
        ? "width 180ms cubic-bezier(0.22, 1, 0.36, 1), height 180ms cubic-bezier(0.22, 1, 0.36, 1), transform 180ms cubic-bezier(0.22, 1, 0.36, 1)"
        : "none",
    }
    : {
      transform: `translate3d(${pan.x}px, ${pan.y}px, 0)`,
      transition: smoothTransform
        ? "transform 180ms cubic-bezier(0.22, 1, 0.36, 1)"
        : "none",
    };

  return (
    <AnimatePresence>
      {activeFile && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18, ease: IOS_EASE }}
          style={{
            backgroundColor: `rgba(0, 0, 0, ${(0.95 * backdropAlpha).toFixed(3)})`,
          }}
          className="fixed inset-0 z-50 flex flex-col overscroll-none text-white"
        >
          {/* Top Glass Toolbar */}
          <div className="relative z-40 border-b border-white/10 bg-black/50 pt-[env(safe-area-inset-top)] backdrop-blur-xl">
            <div className="flex items-center justify-between gap-1.5 px-2.5 py-2.5 sm:gap-2 sm:px-5 sm:py-3">
              <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-2.5">
                <button
                  type="button"
                  onClick={requestClose}
                  aria-label="Tutup"
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20 sm:h-10 sm:w-10"
                >
                  <X className="h-5 w-5" strokeWidth={1.75} />
                </button>

                {renaming ? (
                  <div className="flex min-w-0 max-w-md flex-1 items-center gap-1.5">
                    <div className="flex h-9 min-w-0 flex-1 items-center overflow-hidden rounded-xl border border-white/25 bg-white/10 transition-colors focus-within:border-[var(--accent)]">
                      <input
                        ref={renameInputRef}
                        type="text"
                        autoFocus
                        value={draftStem}
                        onChange={(e) => setDraftStem(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            void handleRenameSubmit();
                          } else if (e.key === "Escape") {
                            e.stopPropagation();
                            setDraftStem(activeStem);
                            setRenaming(false);
                          }
                        }}
                        className="h-full min-w-0 flex-1 bg-transparent px-3 text-sm text-white outline-none"
                      />
                      {activeExt && (
                        <span
                          aria-label="Ekstensi file terkunci"
                          title="Ekstensi file dikunci"
                          className="flex h-full shrink-0 select-none items-center border-l border-white/15 bg-white/10 px-2.5 font-mono text-xs font-medium text-white/75"
                        >
                          {activeExt}
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      disabled={isRenaming}
                      onClick={() => void handleRenameSubmit()}
                      aria-label="Simpan nama"
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--accent)] text-white disabled:opacity-50"
                    >
                      <Check className="h-4 w-4" strokeWidth={2} />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDraftStem(activeStem);
                        setRenaming(false);
                      }}
                      aria-label="Batal ubah nama"
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/10 text-white/80 hover:bg-white/20"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                ) : (
                  <div className="min-w-0 flex-1 overflow-hidden">
                    <div className="flex min-w-0 items-center gap-1">
                      <span className="min-w-0 truncate whitespace-nowrap text-sm font-semibold">
                        {activeFile.name}
                      </span>
                      {canWrite && (
                        <button
                          type="button"
                          onClick={startRename}
                          title="Ubah nama file"
                          aria-label="Ubah nama file"
                          className="shrink-0 rounded-lg p-1 text-white/60 transition-colors hover:bg-white/10 hover:text-white"
                        >
                          <PencilLine className="h-3.5 w-3.5" strokeWidth={1.6} />
                        </button>
                      )}
                    </div>
                    <div className="truncate whitespace-nowrap text-xs tabular-nums text-white/65">
                      {formatBytes(activeFile.sizeBytes)} •{" "}
                      {formatShortDate(activeFile.takenAt ?? activeFile.createdAt)}
                    </div>
                  </div>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
                {isImage && canLoadOriginal && (
                  originalUrl ? (
                    <span
                      title={`Resolusi asli${
                        activeFile.width && activeFile.height
                          ? ` (${activeFile.width} × ${activeFile.height} px)`
                          : ""
                      }`}
                      className="hidden h-7 select-none items-center rounded-full border border-emerald-400/25 bg-emerald-400/10 px-2.5 text-[11px] font-semibold tracking-wide text-emerald-300 sm:inline-flex"
                    >
                      HD
                    </span>
                  ) : shouldLoadOriginal && originalStatus === "loading" ? (
                    <span
                      title="Memuat resolusi asli..."
                      className="hidden h-7 select-none items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-2.5 text-[11px] font-medium text-white/75 sm:inline-flex"
                    >
                      <Loader2 className="h-3 w-3 animate-spin" strokeWidth={2} />
                      <span>Memuat HD</span>
                    </span>
                  ) : null
                )}

                {isImage && (
                  <div className="hidden items-center rounded-full border border-white/10 bg-white/10 p-0.5 sm:inline-flex">
                    <button
                      type="button"
                      onClick={() => zoomByFactor(1 / BUTTON_ZOOM_FACTOR, true)}
                      disabled={zoom <= MIN_ZOOM}
                      aria-label="Perkecil"
                      title="Perkecil (-)"
                      className="flex h-9 w-9 items-center justify-center rounded-full text-white transition-colors hover:bg-white/15 disabled:opacity-35 disabled:hover:bg-transparent"
                    >
                      <ZoomOut className="h-4 w-4" strokeWidth={1.75} />
                    </button>
                    <button
                      type="button"
                      onClick={() => resetZoomAndPan(true)}
                      aria-label="Reset zoom"
                      title="Klik untuk reset ke 100%"
                      className={`h-9 min-w-[3.75rem] rounded-full px-2 text-xs font-semibold tabular-nums transition-colors ${
                        zoom > MIN_ZOOM
                          ? "text-white hover:bg-white/15"
                          : "text-white/75 hover:bg-white/10"
                      }`}
                    >
                      {zoomPercent}%
                    </button>
                    <button
                      type="button"
                      onClick={() => zoomByFactor(BUTTON_ZOOM_FACTOR, true)}
                      disabled={zoom >= MAX_ZOOM}
                      aria-label="Perbesar"
                      title="Perbesar (+)"
                      className="flex h-9 w-9 items-center justify-center rounded-full text-white transition-colors hover:bg-white/15 disabled:opacity-35 disabled:hover:bg-transparent"
                    >
                      <ZoomIn className="h-4 w-4" strokeWidth={1.75} />
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  onClick={toggleInfoOpen}
                  aria-label="Info detail"
                  aria-pressed={infoOpen || infoPinned}
                  title={
                    infoPinned
                      ? "Lepas sematan & tutup info (I)"
                      : infoOpen
                        ? "Tutup info detail (I)"
                        : "Buka info detail (I)"
                  }
                  className={`flex h-9 w-9 items-center justify-center rounded-full transition-colors sm:h-10 sm:w-10 ${
                    infoOpen || infoPinned
                      ? "bg-[var(--accent)] text-white"
                      : infoVisible
                        ? "bg-white/25 text-white"
                        : "bg-white/10 text-white hover:bg-white/20"
                  }`}
                >
                  <Info className="h-[18px] w-[18px]" strokeWidth={1.75} />
                </button>

                {canDelete && (
                  <button
                    type="button"
                    onClick={() => onDelete(activeFile)}
                    aria-label="Hapus"
                    className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-red-300 transition-colors hover:bg-red-500/30 sm:h-10 sm:w-10"
                  >
                    <Trash2 className="h-[18px] w-[18px]" strokeWidth={1.75} />
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => onDownload(activeFile)}
                  aria-label="Unduh HD"
                  className="inline-flex h-9 w-9 items-center justify-center gap-2 rounded-full bg-[var(--accent)] text-sm font-semibold text-white transition-colors hover:bg-[var(--accent-hover)] active:scale-[0.97] sm:h-10 sm:w-auto sm:px-4"
                >
                  <Download className="h-4 w-4" strokeWidth={1.75} />
                  <span className="hidden sm:inline">Unduh HD</span>
                </button>
              </div>
            </div>
          </div>

          {/* Stage + Hover/Open/Pinned Info Drawer */}
          <div className="relative flex flex-1 overflow-hidden">
            <div
              ref={stageRef}
              onPointerDownCapture={handleStagePointerDownCapture}
              onClick={handleStageBackdropClick}
              className="relative flex flex-1 items-center justify-center overflow-hidden p-2 touch-none sm:p-6"
            >
              {hasPrev && (
                <button
                  type="button"
                  onClick={navigatePrev}
                  aria-label="Sebelumnya"
                  className="absolute left-3 z-20 hidden h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-black/50 text-white backdrop-blur-md transition-colors hover:bg-black/75 sm:flex"
                >
                  <ChevronLeft className="h-5 w-5" strokeWidth={1.75} />
                </button>
              )}

              {hasNext && (
                <button
                  type="button"
                  onClick={navigateNext}
                  aria-label="Berikutnya"
                  className="absolute right-3 z-20 hidden h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-black/50 text-white backdrop-blur-md transition-all hover:bg-black/75 sm:right-5 sm:flex"
                >
                  <ChevronRight className="h-5 w-5" strokeWidth={1.75} />
                </button>
              )}

              <AnimatePresence mode="popLayout" custom={slideDirection} initial={false}>
                <motion.div
                  key={activeFile.id}
                  custom={slideDirection}
                  variants={SLIDE_VARIANTS}
                  initial="enter"
                  animate="center"
                  exit="exit"
                  transition={
                    slideDirection === 0
                      ? { duration: 0 }
                      : {
                        x: { duration: 0.22, ease: IOS_EASE },
                        opacity: { duration: 0.18, ease: IOS_EASE },
                      }
                  }
                  className="relative flex h-full w-full items-center justify-center"
                >
                  <div
                    style={{
                      transform:
                        swipeOffset.x !== 0 || swipeOffset.y !== 0
                          ? `translate3d(${swipeOffset.x}px, ${swipeOffset.y}px, 0)`
                          : undefined,
                      transition: isSwipeDragging
                        ? "none"
                        : "transform 210ms cubic-bezier(0.22, 1, 0.36, 1)",
                    }}
                    className="relative flex h-full w-full items-center justify-center"
                  >
                    {zoom <= 1.01 && prevFile && (
                      <AdjacentSlidePreview key={`prev-${prevFile.id}`} file={prevFile} side="prev" />
                    )}
                    {zoom <= 1.01 && nextFile && (
                      <AdjacentSlidePreview key={`next-${nextFile.id}`} file={nextFile} side="next" />
                    )}
                    {activeFile.mediaKind === "image" ? (
                      <div
                        onDoubleClick={handleImageDoubleClick}
                        onPointerDown={handlePointerDown}
                        onPointerMove={handlePointerMove}
                        onPointerUp={handlePointerEnd}
                        onPointerCancel={handlePointerEnd}
                        className={`relative flex h-full w-full select-none items-center justify-center touch-none ${
                          zoom > MIN_ZOOM
                            ? isDragging
                              ? "cursor-grabbing"
                              : "cursor-grab"
                            : "cursor-default"
                        }`}
                      >
                        {imageFailed ? (
                          <div
                            data-lightbox-media="true"
                            className="flex max-w-sm flex-col items-center gap-4 rounded-2xl border border-white/15 bg-white/10 p-8 text-center backdrop-blur-xl"
                          >
                            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-white/10 text-[var(--accent)]">
                              <ImageOff className="h-7 w-7" strokeWidth={1.6} />
                            </div>
                            <div>
                              <p className="text-base font-semibold text-white">
                                Gagal memuat gambar
                              </p>
                              <p className="mt-1.5 text-xs tabular-nums text-white/65">
                                {activeFile.name} • {formatBytes(activeFile.sizeBytes)}
                              </p>
                            </div>
                            <div className="flex flex-wrap items-center justify-center gap-2.5">
                              <button
                                type="button"
                                onClick={handleRetryImage}
                                className="inline-flex h-10 items-center gap-2 rounded-xl border border-white/20 bg-white/10 px-4 text-sm font-semibold text-white transition-colors hover:bg-white/20 active:scale-[0.97]"
                              >
                                <RefreshCw className="h-4 w-4" strokeWidth={1.75} />
                                <span>Coba lagi</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => onDownload(activeFile)}
                                className="inline-flex h-10 items-center gap-2 rounded-xl bg-[var(--accent)] px-5 text-sm font-semibold text-white transition-colors hover:bg-[var(--accent-hover)] active:scale-[0.97]"
                              >
                                <Download className="h-4 w-4" strokeWidth={1.75} />
                                <span>Unduh HD</span>
                              </button>
                            </div>
                          </div>
                        ) : !displayUrl ? (
                          <div data-lightbox-media="true" className="inline-flex">
                            <ThumbHashCanvas
                              hash={activeFile.thumbhash}
                              className="max-h-[82vh] max-w-[92vw] rounded-xl object-contain"
                            />
                          </div>
                        ) : (
                          <img
                            data-lightbox-media="true"
                            src={displayUrl}
                            alt={activeFile.name}
                            decoding="async"
                            draggable={false}
                            onError={() => {
                              const brokenUrl = displayUrl;
                              if (!brokenUrl) return;
                              setFailedImgState((prev) => {
                                if (prev.fileId !== activeFile.id) {
                                  return { fileId: activeFile.id, urls: [brokenUrl] };
                                }
                                if (prev.urls.includes(brokenUrl)) return prev;
                                return { fileId: activeFile.id, urls: [...prev.urls, brokenUrl] };
                              });
                            }}
                            onLoad={(e) => {
                              const nw = e.currentTarget.naturalWidth;
                              const nh = e.currentTarget.naturalHeight;
                              if (nw > 0 && nh > 0) {
                                setImgNatural((prev) =>
                                  prev &&
                                  prev.fileId === activeFile.id &&
                                  prev.width === nw &&
                                  prev.height === nh
                                    ? prev
                                    : { fileId: activeFile.id, width: nw, height: nh }
                                );
                              }
                            }}
                            style={imgStyle}
                            className={`${
                              hasMeasuredBase
                                ? "select-none rounded-xl object-contain"
                                : "max-h-[82vh] max-w-[92vw] select-none rounded-xl object-contain"
                            } ${zoom <= MIN_ZOOM ? "cursor-zoom-in" : ""}`}
                          />
                        )}
                      </div>
                    ) : activeFile.mediaKind === "video" ? (
                      <LightboxVideoPlayer
                        key={activeFile.id}
                        file={activeFile}
                        onDownload={onDownload}
                      />
                    ) : (
                      <div
                        data-lightbox-media="true"
                        className="flex flex-col items-center gap-4 rounded-2xl border border-white/15 bg-white/10 p-8 text-center backdrop-blur-xl"
                      >
                        <FileText
                          className="h-12 w-12 text-[var(--accent)]"
                          strokeWidth={1.5}
                        />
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
                </motion.div>
              </AnimatePresence>
            </div>

            {/* Info Metadata Sheet (Mobile Bottom Overlay / Desktop Right Panel) */}
            <AnimatePresence>
              {infoVisible && (
                <>
                  <motion.div
                    aria-hidden="true"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.16 }}
                    onClick={closeInfoPanel}
                    className="fixed inset-0 z-20 bg-black/45 sm:hidden"
                  />
                  <motion.aside
                    aria-label="Informasi file"
                    initial={{ y: 24, opacity: 0 }}
                    animate={{ y: 0, opacity: 1 }}
                    exit={{ y: 24, opacity: 0 }}
                    transition={{ duration: 0.2, ease: IOS_EASE }}
                    className="fixed inset-x-0 bottom-0 z-30 flex max-h-[72vh] shrink-0 flex-col overflow-y-auto rounded-t-3xl border-t border-white/10 bg-zinc-950/95 p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] shadow-2xl backdrop-blur-2xl sm:static sm:inset-auto sm:max-h-none sm:w-80 sm:rounded-none sm:border-l sm:border-t-0 sm:pb-5"
                  >
                    <div
                      aria-hidden="true"
                      className="mx-auto mb-3 h-1 w-10 shrink-0 rounded-full bg-white/25 sm:hidden"
                    />
                    <div className="mb-4 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <h3 className="text-sm font-semibold text-white">Informasi file</h3>
                        {infoPinned && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent)]/20 px-2 py-0.5 text-[10px] font-medium text-[var(--accent)]">
                            <Pin className="h-2.5 w-2.5" />
                            Disematkan
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            setInfoPinned((prev) => {
                              const next = !prev;
                              if (!next) {
                                setInfoOpen(false);
                              }
                              return next;
                            })
                          }
                          title={infoPinned ? "Lepas sematan" : "Sematkan panel"}
                          aria-label={infoPinned ? "Lepas sematan info" : "Sematkan panel info"}
                          className={`hidden h-7 w-7 items-center justify-center rounded-full transition-colors sm:flex ${
                            infoPinned
                              ? "bg-[var(--accent)] text-white"
                              : "bg-white/10 text-white/70 hover:text-white"
                          }`}
                        >
                          <Pin className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={closeInfoPanel}
                          aria-label="Tutup informasi file"
                          className="flex h-7 w-7 items-center justify-center rounded-full bg-white/10 text-white/75 transition-colors hover:text-white"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                    </div>

                    <FileMetadataList
                      file={activeFile}
                      effectiveLastSeenAt={effectiveLastSeenAt}
                      variant="dark"
                    />
                  </motion.aside>
                </>
              )}
            </AnimatePresence>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
