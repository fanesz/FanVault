import { useCallback, useEffect, useRef, useState } from "react";
import { Download, Film, Loader2, Play, RefreshCw, X } from "lucide-react";
import { toast } from "sonner";
import { ThumbHashCanvas } from "@components/ThumbHashCanvas";
import {
  buildAudioTrackUrl,
  buildMediaUrl,
  getApiErrorMessage,
  peekMediaUrl,
  useCachedMedia,
  vaultService,
  type FileItem,
  type MediaAudioTrack,
  type MediaSubtitleTrack,
  type MediaTracksResponse,
} from "@stores/index";
import { ensureFreshAccessToken } from "@stores/shared/client";
import { formatBytes } from "@utils/format";
import { useIsPresent } from "motion/react";
import {
  cleanCueText,
  normalizeToWebVtt,
  readSubtitleStyle,
  saveSubtitleStyle,
  type SubtitleStyle,
} from "../../../../utils/subtitle";
import type { ActiveSubtitleSelection } from "../VideoTrackMenu";
import { SubtitleOverlay } from "./SubtitleOverlay";
import { VideoControlsBar } from "./VideoControlsBar";
import { VideoGestureOverlay, type HudToastState } from "./VideoGestureOverlay";
import {
  clearVideoProgress,
  formatVideoTimestamp,
  PLAYBACK_SPEEDS,
  readSavedMediaVolume,
  readSavedPlaybackRate,
  readVideoProgress,
  saveMediaVolume,
  savePlaybackRate,
  saveVideoProgress,
} from "./videoStorage";

type VideoPlaybackMode = "original" | "stream" | "unsupported";

const VIDEO_BLANK_CHECK_MS = 2000;
const HUD_HIDE_DELAY_MS = 2600;

export interface CustomVideoPlayerProps {
  file: FileItem;
  keyboardDisabled?: boolean;
  onDownload: (file: FileItem) => void;
}

export function CustomVideoPlayer({
  file,
  keyboardDisabled = false,
  onDownload,
}: CustomVideoPlayerProps) {
  const isPresent = useIsPresent();
  const [mode, setMode] = useState<VideoPlaybackMode>("original");
  const [transcoding, setTranscoding] = useState(false);
  const [loadingVideo, setLoadingVideo] = useState(true);
  const [isBuffering, setIsBuffering] = useState(false);
  const [videoSrc, setVideoSrc] = useState<string | null>(null);
  const [errorReason, setErrorReason] = useState<string | null>(null);
  const [attemptKey, setAttemptKey] = useState(0);

  // Media playback state
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedEnd, setBufferedEnd] = useState(0);
  const [volume, setVolume] = useState(() => readSavedMediaVolume().volume);
  const [muted, setMuted] = useState(() => readSavedMediaVolume().muted);
  const [playbackRate, setPlaybackRate] = useState(() => readSavedPlaybackRate());
  const [isHoldSpeedActive, setIsHoldSpeedActive] = useState(false);

  // Fullscreen, PiP & HUD state
  const [isContainerFullscreen, setIsContainerFullscreen] = useState(false);
  const [isNativeVideoFullscreen, setIsNativeVideoFullscreen] = useState(false);
  const [isPiP, setIsPiP] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [hudToast, setHudToast] = useState<HudToastState | null>(null);
  const [seekFeedback, setSeekFeedback] = useState<{
    side: "left" | "right";
    totalSec: number;
    key: number;
  } | null>(null);

  // Resume, tracks & subtitles
  const [resumePromptSec, setResumePromptSec] = useState<number | null>(() =>
    readVideoProgress(file.id)
  );
  const [tracks, setTracks] = useState<MediaTracksResponse | null>(null);
  const [selectedAudioIndex, setSelectedAudioIndex] = useState<number | null>(null);
  const [extAudioSrc, setExtAudioSrc] = useState<string | null>(null);
  const [loadingAudio, setLoadingAudio] = useState(false);
  const [activeSubtitle, setActiveSubtitle] = useState<ActiveSubtitleSelection>({ kind: "off" });
  const [subtitleBlobUrl, setSubtitleBlobUrl] = useState<string | null>(null);
  const [loadingSubtitle, setLoadingSubtitle] = useState(false);
  const [activeCueLines, setActiveCueLines] = useState<string[]>([]);
  const [subtitleStyle, setSubtitleStyle] = useState<SubtitleStyle>(() => readSubtitleStyle());

  const { url: thumbPosterUrl } = useCachedMedia(file.id, "thumb", file.thumbStatus);
  const posterUrl = thumbPosterUrl ?? peekMediaUrl(file.id, "thumb_sm");
  const showLoadingOverlay = !videoSrc || loadingVideo || (mode === "stream" && transcoding);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const extAudioRef = useRef<HTMLAudioElement | null>(null);
  const blankCheckTimerRef = useRef<number | null>(null);
  const hideControlsTimerRef = useRef<number | null>(null);
  const hudToastTimerRef = useRef<number | null>(null);
  const seekFeedbackTimerRef = useRef<number | null>(null);
  const seekAccumRef = useRef<{ side: "left" | "right"; totalSec: number; expiresAt: number } | null>(
    null
  );
  const tokenRetriedRef = useRef(false);
  const usedTokenRef = useRef<string | null>(null);
  const mountedRef = useRef(true);
  const lastSavedProgressAtRef = useRef(0);
  const isResumingSeekRef = useRef(false);
  const subtitleBlobUrlRef = useRef<string | null>(null);
  const lastActiveSubRef = useRef<{
    selection: ActiveSubtitleSelection;
    vttText: string;
  } | null>(null);
  const preHoldRateRef = useRef<number>(playbackRate);
  const preHoldWasPausedRef = useRef<boolean>(false);

  const canPiP =
    typeof document !== "undefined" &&
    "pictureInPictureEnabled" in document &&
    Boolean(document.pictureInPictureEnabled);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (hideControlsTimerRef.current !== null) window.clearTimeout(hideControlsTimerRef.current);
      if (hudToastTimerRef.current !== null) window.clearTimeout(hudToastTimerRef.current);
      if (seekFeedbackTimerRef.current !== null) window.clearTimeout(seekFeedbackTimerRef.current);
      if (subtitleBlobUrlRef.current) {
        URL.revokeObjectURL(subtitleBlobUrlRef.current);
        subtitleBlobUrlRef.current = null;
      }
    };
  }, []);

  const showHudToast = useCallback((label: string) => {
    if (hudToastTimerRef.current !== null) {
      window.clearTimeout(hudToastTimerRef.current);
    }
    setHudToast({ id: Date.now(), label });
    hudToastTimerRef.current = window.setTimeout(() => {
      hudToastTimerRef.current = null;
      setHudToast(null);
    }, 1100);
  }, []);

  const clearBlankCheckTimer = useCallback(() => {
    if (blankCheckTimerRef.current !== null) {
      window.clearTimeout(blankCheckTimerRef.current);
      blankCheckTimerRef.current = null;
    }
  }, []);

  const clearHideControlsTimer = useCallback(() => {
    if (hideControlsTimerRef.current !== null) {
      window.clearTimeout(hideControlsTimerRef.current);
      hideControlsTimerRef.current = null;
    }
  }, []);

  const bumpControlsVisible = useCallback(() => {
    setControlsVisible(true);
    clearHideControlsTimer();
    hideControlsTimerRef.current = window.setTimeout(() => {
      hideControlsTimerRef.current = null;
      setControlsVisible(false);
    }, HUD_HIDE_DELAY_MS);
  }, [clearHideControlsTimer]);

  useEffect(() => {
    if (!isPlaying || popoverOpen || isScrubbing || loadingAudio || loadingSubtitle) {
      clearHideControlsTimer();
      setControlsVisible(true);
      return;
    }
    bumpControlsVisible();
    return () => clearHideControlsTimer();
  }, [
    isPlaying,
    popoverOpen,
    isScrubbing,
    loadingAudio,
    loadingSubtitle,
    bumpControlsVisible,
    clearHideControlsTimer,
  ]);

  const releaseVideoElement = useCallback(
    (el: HTMLVideoElement | null) => {
      if (!el) return;
      try {
        if (Number.isFinite(el.currentTime) && Number.isFinite(el.duration) && el.duration > 0) {
          saveVideoProgress(file.id, el.currentTime, el.duration);
        }
        el.pause();
        el.removeAttribute("src");
        el.load();
      } catch {
        // ignore
      }
    },
    [file.id]
  );

  // Auto-hide "Lanjutkan dari MM:SS" pill after 10s once ready
  useEffect(() => {
    if (resumePromptSec === null || showLoadingOverlay) return;
    const timer = window.setTimeout(() => setResumePromptSec(null), 10_000);
    return () => window.clearTimeout(timer);
  }, [resumePromptSec, showLoadingOverlay]);

  // Probe embedded subtitle & audio tracks once per video
  useEffect(() => {
    if (!isPresent) return;
    let cancelled = false;
    void vaultService
      .getMediaTracks(file.id)
      .then((res) => {
        if (!cancelled) setTracks(res);
      })
      .catch(() => {
        // Non-fatal
      });
    return () => {
      cancelled = true;
    };
  }, [file.id, isPresent]);

  // Track wrapper fullscreen, native <video> fullscreen, and PiP state
  useEffect(() => {
    const onFullscreenChange = () => {
      const fsEl =
        document.fullscreenElement ??
        (document as Document & { webkitFullscreenElement?: Element | null })
          .webkitFullscreenElement ??
        null;
      const inContainer = Boolean(fsEl && fsEl === containerRef.current);
      setIsContainerFullscreen(inContainer);
      setIsNativeVideoFullscreen(Boolean(fsEl && fsEl === videoRef.current));

      // Unlock screen orientation when exiting fullscreen on mobile
      if (!inContainer && !fsEl) {
        try {
          const orient = screen.orientation as ScreenOrientation & { unlock?: () => void };
          orient?.unlock?.();
        } catch {
          // ignore
        }
      }
    };
    document.addEventListener("fullscreenchange", onFullscreenChange);
    document.addEventListener("webkitfullscreenchange", onFullscreenChange);
    return () => {
      document.removeEventListener("fullscreenchange", onFullscreenChange);
      document.removeEventListener("webkitfullscreenchange", onFullscreenChange);
    };
  }, []);

  // Track Picture-in-Picture events via native DOM listeners
  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    const onEnterPiP = () => setIsPiP(true);
    const onLeavePiP = () => setIsPiP(false);
    el.addEventListener("enterpictureinpicture", onEnterPiP);
    el.addEventListener("leavepictureinpicture", onLeavePiP);
    return () => {
      el.removeEventListener("enterpictureinpicture", onEnterPiP);
      el.removeEventListener("leavepictureinpicture", onLeavePiP);
    };
  }, [videoSrc, mode, attemptKey]);

  // Ensure access token is fresh before setting video src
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

  // Critical Android WebView cleanup: immediately release hardware MediaCodec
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

  // Sync volume & muted cleanly to whichever audio source is active (<video> or external <audio>)
  useEffect(() => {
    const videoEl = videoRef.current;
    const audioEl = extAudioRef.current;
    if (extAudioSrc && audioEl) {
      if (videoEl) videoEl.muted = true;
      audioEl.volume = volume;
      audioEl.muted = muted;
    } else if (videoEl) {
      videoEl.volume = volume;
      videoEl.muted = muted;
    }
  }, [volume, muted, extAudioSrc, videoSrc]);

  // Sync playbackRate to both <video> and external <audio>
  const effectiveRate = isHoldSpeedActive ? 2 : playbackRate;
  useEffect(() => {
    if (videoRef.current) videoRef.current.playbackRate = effectiveRate;
    if (extAudioRef.current) extAudioRef.current.playbackRate = effectiveRate;
  }, [effectiveRate, videoSrc, extAudioSrc]);

  // Load separate audio-only stream (/v1/files/{id}/audio/{streamIndex})
  useEffect(() => {
    if (!isPresent || selectedAudioIndex === null) {
      setExtAudioSrc(null);
      setLoadingAudio(false);
      return;
    }

    let cancelled = false;
    setLoadingAudio(true);

    void ensureFreshAccessToken().then((freshToken) => {
      if (cancelled) return;
      const tokenOpt = freshToken ? { token: freshToken } : undefined;
      setExtAudioSrc(buildAudioTrackUrl(file.id, selectedAudioIndex, tokenOpt));
    });

    return () => {
      cancelled = true;
    };
  }, [file.id, selectedAudioIndex, isPresent]);

  // Keep external <audio> tightly synchronized with <video>
  useEffect(() => {
    const videoEl = videoRef.current;
    const audioEl = extAudioRef.current;
    if (!videoEl || !audioEl || !extAudioSrc) return;

    const syncPlay = () => {
      if (Number.isFinite(videoEl.currentTime)) {
        if (Math.abs(audioEl.currentTime - videoEl.currentTime) > 0.25) {
          audioEl.currentTime = videoEl.currentTime;
        }
      }
      audioEl.playbackRate = videoEl.playbackRate;
      void audioEl.play().catch(() => undefined);
    };
    const syncPause = () => audioEl.pause();
    const syncSeek = () => {
      if (Number.isFinite(videoEl.currentTime)) {
        audioEl.currentTime = videoEl.currentTime;
      }
    };
    const syncRate = () => {
      audioEl.playbackRate = videoEl.playbackRate;
    };
    const syncDrift = () => {
      if (!videoEl.paused && !audioEl.paused && Number.isFinite(videoEl.currentTime)) {
        if (Math.abs(audioEl.currentTime - videoEl.currentTime) > 0.35) {
          audioEl.currentTime = videoEl.currentTime;
        }
      }
    };

    videoEl.addEventListener("play", syncPlay);
    videoEl.addEventListener("playing", syncPlay);
    videoEl.addEventListener("pause", syncPause);
    videoEl.addEventListener("waiting", syncPause);
    videoEl.addEventListener("seeking", syncSeek);
    videoEl.addEventListener("seeked", syncSeek);
    videoEl.addEventListener("ratechange", syncRate);
    videoEl.addEventListener("timeupdate", syncDrift);

    return () => {
      videoEl.removeEventListener("play", syncPlay);
      videoEl.removeEventListener("playing", syncPlay);
      videoEl.removeEventListener("pause", syncPause);
      videoEl.removeEventListener("waiting", syncPause);
      videoEl.removeEventListener("seeking", syncSeek);
      videoEl.removeEventListener("seeked", syncSeek);
      videoEl.removeEventListener("ratechange", syncRate);
      videoEl.removeEventListener("timeupdate", syncDrift);
      try {
        audioEl.pause();
        audioEl.removeAttribute("src");
        audioEl.load();
      } catch {
        // ignore
      }
    };
  }, [extAudioSrc, videoSrc, mode, attemptKey]);

  // Subtitle blob URL helper
  const setNewSubtitleBlob = useCallback((vttText: string | null) => {
    if (subtitleBlobUrlRef.current) {
      URL.revokeObjectURL(subtitleBlobUrlRef.current);
      subtitleBlobUrlRef.current = null;
    }
    if (!vttText) {
      setSubtitleBlobUrl(null);
      setActiveCueLines([]);
      return;
    }
    const blob = new Blob([vttText], { type: "text/vtt;charset=utf-8" });
    const nextUrl = URL.createObjectURL(blob);
    subtitleBlobUrlRef.current = nextUrl;
    setSubtitleBlobUrl(nextUrl);
  }, []);

  // Sync HTML5 TextTrack active cues into custom SubtitleOverlay
  useEffect(() => {
    const el = videoRef.current;
    if (!el || !subtitleBlobUrl) {
      setActiveCueLines([]);
      return;
    }

    let boundTrack: TextTrack | null = null;
    const syncCues = () => {
      if (!boundTrack) return;
      const cues = boundTrack.activeCues;
      if (!cues || cues.length === 0) {
        setActiveCueLines([]);
        return;
      }
      const lines: string[] = [];
      for (let i = 0; i < cues.length; i++) {
        const cue = cues[i] as VTTCue;
        const text = cleanCueText(cue.text ?? "");
        if (text) lines.push(text);
      }
      setActiveCueLines(lines);
    };

    const bind = () => {
      const list = el.textTracks;
      if (!list || list.length === 0) return;
      const t = list[0];
      boundTrack = t;
      t.mode = isNativeVideoFullscreen ? "showing" : "hidden";
      t.addEventListener("cuechange", syncCues);
      syncCues();
    };

    bind();
    const onAddTrack = () => {
      if (!boundTrack) bind();
    };
    el.textTracks?.addEventListener?.("addtrack", onAddTrack);

    return () => {
      el.textTracks?.removeEventListener?.("addtrack", onAddTrack);
      if (boundTrack) {
        boundTrack.removeEventListener("cuechange", syncCues);
        boundTrack.mode = "disabled";
      }
    };
  }, [subtitleBlobUrl, videoSrc, mode, attemptKey, isNativeVideoFullscreen]);

  // Playback action handlers
  const handleTogglePlay = useCallback(() => {
    const el = videoRef.current;
    if (!el) return;
    if (el.paused) {
      void el.play().catch(() => undefined);
    } else {
      el.pause();
    }
  }, []);

  const handleSeekTo = useCallback((targetTime: number) => {
    const el = videoRef.current;
    if (!el) return;
    const maxDur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : targetTime;
    const clamped = Math.min(Math.max(0, targetTime), maxDur);
    try {
      el.currentTime = clamped;
      setCurrentTime(clamped);
    } catch {
      // ignore
    }
  }, []);

  const handleSkipBy = useCallback(
    (deltaSec: number, showRipple = true) => {
      const el = videoRef.current;
      if (!el) return;
      const base = Number.isFinite(el.currentTime) ? el.currentTime : 0;
      handleSeekTo(base + deltaSec);

      if (showRipple) {
        const side: "left" | "right" = deltaSec < 0 ? "left" : "right";
        const now = Date.now();
        const prev = seekAccumRef.current;
        const nextTotal =
          prev && prev.side === side && now < prev.expiresAt
            ? prev.totalSec + Math.abs(deltaSec)
            : Math.abs(deltaSec);
        seekAccumRef.current = { side, totalSec: nextTotal, expiresAt: now + 750 };
        setSeekFeedback({ side, totalSec: nextTotal, key: now });

        if (seekFeedbackTimerRef.current !== null) {
          window.clearTimeout(seekFeedbackTimerRef.current);
        }
        seekFeedbackTimerRef.current = window.setTimeout(() => {
          seekFeedbackTimerRef.current = null;
          setSeekFeedback(null);
        }, 680);
      }
    },
    [handleSeekTo]
  );

  const handleChangeVolume = useCallback((nextVol: number) => {
    const clamped = Math.min(1, Math.max(0, Number(nextVol.toFixed(2))));
    const nextMuted = clamped <= 0;
    setVolume(clamped);
    setMuted(nextMuted);
    saveMediaVolume(clamped, nextMuted);
  }, []);

  const handleToggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      const nextVol = !next && volume <= 0 ? 0.5 : volume;
      if (!next && volume <= 0) setVolume(nextVol);
      saveMediaVolume(nextVol, next);
      return next;
    });
  }, [volume]);

  const handleChangePlaybackRate = useCallback((rate: number) => {
    setPlaybackRate(rate);
    savePlaybackRate(rate);
  }, []);

  const handleHoldSpeedStart = useCallback(() => {
    const el = videoRef.current;
    preHoldRateRef.current = playbackRate;
    preHoldWasPausedRef.current = Boolean(el?.paused);
    setIsHoldSpeedActive(true);
    if (el && el.paused) {
      void el.play().catch(() => undefined);
    }
  }, [playbackRate]);

  const handleHoldSpeedEnd = useCallback(() => {
    setIsHoldSpeedActive(false);
    if (preHoldWasPausedRef.current && videoRef.current && !videoRef.current.paused) {
      videoRef.current.pause();
    }
  }, []);

  const handleToggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) {
      void document.exitFullscreen?.().catch(() => undefined);
      return;
    }
    if (containerRef.current?.requestFullscreen) {
      void containerRef.current
        .requestFullscreen()
        .then(() => {
          // Best-effort landscape lock on mobile portrait devices
          try {
            const orient = screen.orientation as ScreenOrientation & {
              lock?: (mode: string) => Promise<void>;
            };
            if (window.innerWidth < 768) {
              void orient?.lock?.("landscape").catch(() => undefined);
            }
          } catch {
            // ignore
          }
        })
        .catch(() => undefined);
      return;
    }
    // iOS Safari native fullscreen fallback
    const vid = videoRef.current as
      | (HTMLVideoElement & { webkitEnterFullscreen?: () => void })
      | null;
    if (vid?.webkitEnterFullscreen) {
      try {
        vid.webkitEnterFullscreen();
      } catch {
        // ignore
      }
    }
  }, []);

  const handleTogglePiP = useCallback(async () => {
    const el = videoRef.current;
    if (!el || !canPiP) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else {
        await el.requestPictureInPicture();
      }
    } catch {
      toast.error("Picture-in-Picture tidak didukung di perangkat ini");
    }
  }, [canPiP]);

  const handleSelectSubtitleOff = useCallback(() => {
    setActiveSubtitle({ kind: "off" });
    setNewSubtitleBlob(null);
  }, [setNewSubtitleBlob]);

  const handleSelectEmbeddedSubtitle = useCallback(
    async (track: MediaSubtitleTrack, label: string) => {
      setLoadingSubtitle(true);
      try {
        const vtt = normalizeToWebVtt(await vaultService.fetchSubtitleVtt(file.id, track.index));
        if (!mountedRef.current) return;
        const selection: ActiveSubtitleSelection = {
          kind: "embedded",
          index: track.index,
          label,
        };
        lastActiveSubRef.current = { selection, vttText: vtt };
        setNewSubtitleBlob(vtt);
        setActiveSubtitle(selection);
      } catch (err) {
        toast.error(getApiErrorMessage(err, "Gagal memuat subtitle"));
      } finally {
        if (mountedRef.current) setLoadingSubtitle(false);
      }
    },
    [file.id, setNewSubtitleBlob]
  );

  const handlePickLocalSubtitle = useCallback(
    async (picked: File) => {
      setLoadingSubtitle(true);
      try {
        const vtt = normalizeToWebVtt(await picked.text());
        if (!mountedRef.current) return;
        const selection: ActiveSubtitleSelection = { kind: "local", name: picked.name };
        lastActiveSubRef.current = { selection, vttText: vtt };
        setNewSubtitleBlob(vtt);
        setActiveSubtitle(selection);
      } catch {
        toast.error("Gagal membaca file subtitle");
      } finally {
        if (mountedRef.current) setLoadingSubtitle(false);
      }
    },
    [setNewSubtitleBlob]
  );

  const handleQuickToggleSubtitle = useCallback(() => {
    if (activeSubtitle.kind !== "off") {
      handleSelectSubtitleOff();
      showHudToast("Subtitle mati");
      return;
    }
    if (lastActiveSubRef.current) {
      setNewSubtitleBlob(lastActiveSubRef.current.vttText);
      setActiveSubtitle(lastActiveSubRef.current.selection);
      showHudToast("Subtitle aktif");
      return;
    }
    showHudToast("Pilih subtitle di menu CC");
  }, [activeSubtitle.kind, handleSelectSubtitleOff, setNewSubtitleBlob, showHudToast]);

  const handleSelectAudioTrack = useCallback((track: MediaAudioTrack) => {
    setSelectedAudioIndex(track.index);
  }, []);

  const handleChangeSubtitleStyle = useCallback((next: SubtitleStyle) => {
    setSubtitleStyle(next);
    saveSubtitleStyle(next);
  }, []);

  const handleResumeFromSaved = () => {
    if (resumePromptSec === null) return;
    isResumingSeekRef.current = true;
    handleSeekTo(resumePromptSec);
    if (videoRef.current?.paused) {
      void videoRef.current.play().catch(() => undefined);
    }
    setResumePromptSec(null);
    window.setTimeout(() => {
      isResumingSeekRef.current = false;
    }, 400);
  };

  // YouTube-style keyboard shortcuts
  useEffect(() => {
    if (!isPresent || keyboardDisabled || showLoadingOverlay || mode === "unsupported") return;

    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }
      // Let Shift+Arrow bubble to Lightbox for prev/next file navigation
      if (e.shiftKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
        return;
      }

      if (e.key === " " || e.key === "k" || e.key === "K") {
        e.preventDefault();
        handleTogglePlay();
        bumpControlsVisible();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        handleSkipBy(-5, true);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        handleSkipBy(5, true);
      } else if (e.key === "j" || e.key === "J") {
        e.preventDefault();
        handleSkipBy(-10, true);
      } else if (e.key === "l" || e.key === "L") {
        e.preventDefault();
        handleSkipBy(10, true);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        const next = Math.min(1, Math.round(((muted ? 0 : volume) + 0.1) * 100) / 100);
        handleChangeVolume(next);
        showHudToast(`Volume ${Math.round(next * 100)}%`);
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        const next = Math.max(0, Math.round(((muted ? 0 : volume) - 0.1) * 100) / 100);
        handleChangeVolume(next);
        showHudToast(next <= 0 ? "Dibisukan" : `Volume ${Math.round(next * 100)}%`);
      } else if (e.key === "m" || e.key === "M") {
        e.preventDefault();
        handleToggleMute();
        showHudToast(!muted ? "Dibisukan" : `Volume ${Math.round((volume || 0.5) * 100)}%`);
      } else if (e.key === "f" || e.key === "F") {
        e.preventDefault();
        handleToggleFullscreen();
      } else if (e.key === "p" || e.key === "P") {
        if (canPiP) {
          e.preventDefault();
          void handleTogglePiP();
        }
      } else if (e.key === "c" || e.key === "C") {
        e.preventDefault();
        handleQuickToggleSubtitle();
      } else if (e.key === "<" || (e.shiftKey && e.key === ",")) {
        e.preventDefault();
        const idx = PLAYBACK_SPEEDS.indexOf(playbackRate as (typeof PLAYBACK_SPEEDS)[number]);
        const nextIdx = Math.max(0, (idx === -1 ? 2 : idx) - 1);
        const nextRate = PLAYBACK_SPEEDS[nextIdx];
        handleChangePlaybackRate(nextRate);
        showHudToast(`Kecepatan ${nextRate}×`);
      } else if (e.key === ">" || (e.shiftKey && e.key === ".")) {
        e.preventDefault();
        const idx = PLAYBACK_SPEEDS.indexOf(playbackRate as (typeof PLAYBACK_SPEEDS)[number]);
        const nextIdx = Math.min(PLAYBACK_SPEEDS.length - 1, (idx === -1 ? 2 : idx) + 1);
        const nextRate = PLAYBACK_SPEEDS[nextIdx];
        handleChangePlaybackRate(nextRate);
        showHudToast(`Kecepatan ${nextRate}×`);
      } else if (/^[0-9]$/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (duration > 0) {
          e.preventDefault();
          const pct = Number(e.key) / 10;
          handleSeekTo(duration * pct);
          bumpControlsVisible();
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    isPresent,
    keyboardDisabled,
    showLoadingOverlay,
    mode,
    volume,
    muted,
    playbackRate,
    duration,
    canPiP,
    handleTogglePlay,
    handleSkipBy,
    handleChangeVolume,
    handleToggleMute,
    handleToggleFullscreen,
    handleTogglePiP,
    handleQuickToggleSubtitle,
    handleChangePlaybackRate,
    handleSeekTo,
    bumpControlsVisible,
    showHudToast,
  ]);

  const switchToStream = useCallback(() => {
    clearBlankCheckTimer();
    setMode((prev) => (prev === "original" ? "stream" : prev));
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

  const handleRetry = () => {
    clearBlankCheckTimer();
    tokenRetriedRef.current = false;
    setSelectedAudioIndex(null);
    setExtAudioSrc(null);
    setMode("original");
    setTranscoding(false);
    setLoadingVideo(true);
    setIsBuffering(false);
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
          <p className="text-base font-semibold text-white">Video gagal diputar</p>
          <p className="mt-1.5 text-xs tabular-nums text-white/65">
            {file.name} • {formatBytes(file.sizeBytes)}
          </p>
          {errorReason && <p className="mt-1 text-[11px] text-white/50">{errorReason}</p>}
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

  const effectiveControlsVisible =
    controlsVisible || popoverOpen || isScrubbing || !isPlaying || loadingAudio || loadingSubtitle;

  return (
    <div
      ref={containerRef}
      data-lightbox-media="true"
      onMouseMove={bumpControlsVisible}
      onMouseLeave={() => {
        if (isPlaying && !popoverOpen && !isScrubbing) {
          clearHideControlsTimer();
          setControlsVisible(false);
        }
      }}
      className={
        isContainerFullscreen
          ? "relative flex h-screen w-screen items-center justify-center bg-black"
          : showLoadingOverlay
            ? "relative flex h-[min(52vh,340px)] w-[min(88vw,520px)] items-center justify-center overflow-hidden rounded-2xl bg-zinc-950 shadow-2xl ring-1 ring-white/10"
            : "relative inline-flex max-h-[82vh] max-w-[96vw] items-center justify-center rounded-2xl bg-black shadow-2xl ring-1 ring-white/10 sm:max-w-[94vw]"
      }
    >
      {videoSrc && (
        <video
          ref={videoRef}
          key={`${file.id}:${mode}:${attemptKey}`}
          src={videoSrc}
          poster={posterUrl ?? undefined}
          preload="metadata"
          autoPlay
          playsInline
          onLoadedData={() => {
            setLoadingVideo(false);
            setIsBuffering(false);
          }}
          onLoadedMetadata={(e) => {
            const el = e.currentTarget;
            el.volume = volume;
            el.muted = extAudioSrc ? true : muted;
            el.playbackRate = effectiveRate;
            if (Number.isFinite(el.duration)) setDuration(el.duration);
            setLoadingVideo(false);
          }}
          onDurationChange={(e) => {
            if (Number.isFinite(e.currentTarget.duration)) {
              setDuration(e.currentTarget.duration);
            }
          }}
          onProgress={(e) => {
            const el = e.currentTarget;
            if (el.buffered.length > 0) {
              setBufferedEnd(el.buffered.end(el.buffered.length - 1));
            }
          }}
          onTimeUpdate={(e) => {
            const el = e.currentTarget;
            setCurrentTime(el.currentTime);
            const now = Date.now();
            if (now - lastSavedProgressAtRef.current < 2000) return;
            lastSavedProgressAtRef.current = now;
            saveVideoProgress(file.id, el.currentTime, el.duration);
          }}
          onPlay={() => setIsPlaying(true)}
          onPlaying={(e) => {
            setIsPlaying(true);
            setIsBuffering(false);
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
          onPause={(e) => {
            setIsPlaying(false);
            setIsBuffering(false);
            saveVideoProgress(file.id, e.currentTarget.currentTime, e.currentTarget.duration);
          }}
          onWaiting={() => setIsBuffering(true)}
          onSeeking={() => {
            if (!isResumingSeekRef.current && resumePromptSec !== null) {
              setResumePromptSec(null);
            }
          }}
          onSeeked={() => setIsBuffering(false)}
          onEnded={() => {
            setIsPlaying(false);
            setIsBuffering(false);
            clearVideoProgress(file.id);
            setResumePromptSec(null);
          }}
          onResize={(e) => {
            if (e.currentTarget.videoWidth > 0) {
              clearBlankCheckTimer();
              setLoadingVideo(false);
            }
          }}
          onCanPlay={(e) => {
            setLoadingVideo(false);
            setIsBuffering(false);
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
              : isContainerFullscreen
                ? "fanvault-video block h-full w-full bg-black object-contain opacity-100"
                : "fanvault-video block max-h-[82vh] max-w-[96vw] rounded-2xl bg-black opacity-100 transition-opacity duration-300 sm:max-w-[94vw]"
          }
        >
          {subtitleBlobUrl && (
            <track
              key={subtitleBlobUrl}
              kind="subtitles"
              src={subtitleBlobUrl}
              label={
                activeSubtitle.kind === "embedded"
                  ? activeSubtitle.label
                  : activeSubtitle.kind === "local"
                    ? activeSubtitle.name
                    : "Subtitle"
              }
              default
            />
          )}
        </video>
      )}

      {/* Synced External Audio Track */}
      {extAudioSrc && (
        <audio
          ref={extAudioRef}
          key={extAudioSrc}
          src={extAudioSrc}
          preload="auto"
          className="hidden"
          onCanPlay={(e) => {
            setLoadingAudio(false);
            const videoEl = videoRef.current;
            const audioEl = e.currentTarget;
            audioEl.volume = volume;
            audioEl.muted = muted;
            if (videoEl) {
              videoEl.muted = true;
              audioEl.playbackRate = videoEl.playbackRate;
              if (Number.isFinite(videoEl.currentTime)) {
                if (Math.abs(audioEl.currentTime - videoEl.currentTime) > 0.25) {
                  audioEl.currentTime = videoEl.currentTime;
                }
              }
              if (!videoEl.paused && audioEl.paused) {
                void audioEl.play().catch(() => undefined);
              }
            }
          }}
          onError={() => {
            setLoadingAudio(false);
            setSelectedAudioIndex(null);
            setExtAudioSrc(null);
            if (videoRef.current) {
              videoRef.current.muted = muted;
            }
            toast.error("Gagal memuat track audio pilihan");
          }}
        />
      )}

      {/* YouTube-style Subtitle Overlay (dynamically shifts up/down with HUD) */}
      {!showLoadingOverlay && (
        <SubtitleOverlay
          hasSubtitleTrack={Boolean(subtitleBlobUrl)}
          isNativeVideoFullscreen={isNativeVideoFullscreen}
          cueLines={activeCueLines}
          subtitleStyle={subtitleStyle}
          controlsVisible={effectiveControlsVisible}
        />
      )}

      {/* Interactive Gesture Layer (click, double-click, double-tap -10s/+10s, long-press 2x) */}
      {!showLoadingOverlay && (
        <VideoGestureOverlay
          isPlaying={isPlaying}
          isBuffering={isBuffering}
          controlsVisible={effectiveControlsVisible}
          isHoldSpeedActive={isHoldSpeedActive}
          hudToast={hudToast}
          seekFeedback={seekFeedback}
          onTogglePlay={handleTogglePlay}
          onToggleFullscreen={handleToggleFullscreen}
          onToggleHud={() => {
            if (controlsVisible) {
              clearHideControlsTimer();
              setControlsVisible(false);
            } else {
              bumpControlsVisible();
            }
          }}
          onSkipBy={(delta, fromGesture) => handleSkipBy(delta, fromGesture)}
          onHoldSpeedStart={handleHoldSpeedStart}
          onHoldSpeedEnd={handleHoldSpeedEnd}
        />
      )}

      {/* Resume from last watched timestamp pill */}
      {!showLoadingOverlay && resumePromptSec !== null && !isHoldSpeedActive && (
        <div
          data-no-lightbox-swipe="true"
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
          className="absolute left-2.5 top-2.5 z-20 flex max-w-[calc(100%-1.5rem)] items-center gap-0.5 rounded-full border border-white/20 bg-black/75 p-0.5 pl-1 text-[11px] font-medium text-white shadow-2xl backdrop-blur-xl sm:left-3 sm:top-3 sm:gap-1 sm:p-1 sm:pl-1.5 sm:text-xs"
        >
          <button
            type="button"
            onClick={handleResumeFromSaved}
            className="inline-flex items-center gap-1 rounded-full bg-[var(--accent)] px-2.5 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-[var(--accent-hover)] active:scale-[0.98] sm:gap-1.5 sm:px-3 sm:py-1.5 sm:text-xs"
          >
            <Play className="h-3 w-3 shrink-0 fill-current sm:h-3.5 sm:w-3.5" strokeWidth={2} />
            <span className="truncate whitespace-nowrap tabular-nums">
              <span className="hidden sm:inline">Lanjutkan dari </span>
              <span className="sm:hidden">Lanjut </span>
              {formatVideoTimestamp(resumePromptSec)}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setResumePromptSec(null)}
            aria-label="Tutup saran lanjutkan"
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-white/75 transition-colors hover:bg-white/15 hover:text-white sm:h-7 sm:w-7"
          >
            <X className="h-3 w-3 sm:h-3.5 sm:w-3.5" strokeWidth={2} />
          </button>
        </div>
      )}

      {/* Bottom YouTube-style Custom Controls Bar */}
      {!showLoadingOverlay && (
        <VideoControlsBar
          visible={effectiveControlsVisible && !isHoldSpeedActive}
          isPlaying={isPlaying}
          currentTime={currentTime}
          duration={duration}
          bufferedEnd={bufferedEnd}
          volume={volume}
          muted={muted}
          playbackRate={playbackRate}
          isFullscreen={isContainerFullscreen || isNativeVideoFullscreen}
          canPiP={canPiP}
          isPiP={isPiP}
          subtitles={tracks?.subtitles ?? []}
          audioTracks={tracks?.audio ?? []}
          activeSubtitle={activeSubtitle}
          loadingSubtitle={loadingSubtitle}
          loadingAudio={loadingAudio}
          activeAudioIndex={selectedAudioIndex}
          subtitleStyle={subtitleStyle}
          onTogglePlay={handleTogglePlay}
          onSeekTo={handleSeekTo}
          onSkipBy={(delta) => handleSkipBy(delta, true)}
          onScrubStart={() => setIsScrubbing(true)}
          onScrubEnd={() => setIsScrubbing(false)}
          onChangeVolume={handleChangeVolume}
          onToggleMute={handleToggleMute}
          onChangePlaybackRate={handleChangePlaybackRate}
          onTogglePiP={() => void handleTogglePiP()}
          onToggleFullscreen={handleToggleFullscreen}
          onSelectSubtitleOff={handleSelectSubtitleOff}
          onSelectEmbeddedSubtitle={(track, label) => {
            void handleSelectEmbeddedSubtitle(track, label);
          }}
          onPickLocalSubtitle={(picked) => {
            void handlePickLocalSubtitle(picked);
          }}
          onSelectAudioTrack={handleSelectAudioTrack}
          onChangeSubtitleStyle={handleChangeSubtitleStyle}
          onPopoverOpenChange={setPopoverOpen}
        />
      )}

      {/* Initial Loading / Remux Overlay */}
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
                {mode === "stream" && transcoding ? "Mengonversi video..." : "Memuat video..."}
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
