import type React from "react";
import { useEffect, useRef, useState } from "react";
import {
  Check,
  Gauge,
  Maximize2,
  Minimize2,
  Pause,
  PictureInPicture2,
  Play,
  RotateCcw,
  RotateCw,
  Volume1,
  Volume2,
  VolumeX,
} from "lucide-react";
import type { MediaAudioTrack, MediaSubtitleTrack } from "@stores/index";
import type { SubtitleStyle } from "../../../../utils/subtitle";
import { VideoTrackMenu, type ActiveSubtitleSelection } from "../VideoTrackMenu";
import { formatVideoTimestamp, isIosDevice, PLAYBACK_SPEEDS } from "./videoStorage";

interface VideoControlsBarProps {
  visible: boolean;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  bufferedEnd: number;
  volume: number;
  muted: boolean;
  playbackRate: number;
  isFullscreen: boolean;
  canPiP: boolean;
  isPiP: boolean;
  subtitles: MediaSubtitleTrack[];
  audioTracks: MediaAudioTrack[];
  activeSubtitle: ActiveSubtitleSelection;
  loadingSubtitle: boolean;
  loadingAudio: boolean;
  activeAudioIndex: number | null;
  subtitleStyle: SubtitleStyle;
  onTogglePlay: () => void;
  onSeekTo: (time: number) => void;
  onSkipBy: (deltaSec: number) => void;
  onScrubStart: () => void;
  onScrubEnd: () => void;
  onChangeVolume: (nextVol: number) => void;
  onToggleMute: () => void;
  onChangePlaybackRate: (rate: number) => void;
  onTogglePiP: () => void;
  onToggleFullscreen: () => void;
  onSelectSubtitleOff: () => void;
  onSelectEmbeddedSubtitle: (track: MediaSubtitleTrack, label: string) => void;
  onPickLocalSubtitle: (file: File) => void;
  onSelectAudioTrack: (track: MediaAudioTrack) => void;
  onChangeSubtitleStyle: (next: SubtitleStyle) => void;
  onPopoverOpenChange: (open: boolean) => void;
}

export function VideoControlsBar({
  visible,
  isPlaying,
  currentTime,
  duration,
  bufferedEnd,
  volume,
  muted,
  playbackRate,
  isFullscreen,
  canPiP,
  isPiP,
  subtitles,
  audioTracks,
  activeSubtitle,
  loadingSubtitle,
  loadingAudio,
  activeAudioIndex,
  subtitleStyle,
  onTogglePlay,
  onSeekTo,
  onSkipBy,
  onScrubStart,
  onScrubEnd,
  onChangeVolume,
  onToggleMute,
  onChangePlaybackRate,
  onTogglePiP,
  onToggleFullscreen,
  onSelectSubtitleOff,
  onSelectEmbeddedSubtitle,
  onPickLocalSubtitle,
  onSelectAudioTrack,
  onChangeSubtitleStyle,
  onPopoverOpenChange,
}: VideoControlsBarProps) {
  const [showRemaining, setShowRemaining] = useState(false);
  const [speedOpen, setSpeedOpen] = useState(false);
  const [trackMenuOpen, setTrackMenuOpen] = useState(false);
  const [hoverTime, setHoverTime] = useState<number | null>(null);
  const [hoverPct, setHoverPct] = useState(0);
  const [draggingPct, setDraggingPct] = useState<number | null>(null);
  const [draggingVol, setDraggingVol] = useState(false);

  const trackBarRef = useRef<HTMLDivElement | null>(null);
  const volumeBarRef = useRef<HTMLDivElement | null>(null);
  const speedMenuRef = useRef<HTMLDivElement | null>(null);
  const isIos = isIosDevice();

  useEffect(() => {
    onPopoverOpenChange(speedOpen || trackMenuOpen);
  }, [speedOpen, trackMenuOpen, onPopoverOpenChange]);

  useEffect(() => {
    if (!speedOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (speedMenuRef.current && !speedMenuRef.current.contains(e.target as Node)) {
        setSpeedOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setSpeedOpen(false);
      }
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [speedOpen]);

  const safeDuration = Number.isFinite(duration) && duration > 0 ? duration : 0;
  const playedPct =
    draggingPct !== null
      ? draggingPct
      : safeDuration > 0
        ? Math.min(100, Math.max(0, (currentTime / safeDuration) * 100))
        : 0;
  const bufferedPct =
    safeDuration > 0 ? Math.min(100, Math.max(0, (bufferedEnd / safeDuration) * 100)) : 0;

  const getPctFromClientX = (clientX: number): number => {
    const el = trackBarRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    return Math.min(100, Math.max(0, ((clientX - rect.left) / rect.width) * 100));
  };

  const handleBarPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (safeDuration <= 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const pct = getPctFromClientX(e.clientX);
    setDraggingPct(pct);
    setHoverPct(pct);
    setHoverTime((pct / 100) * safeDuration);
    onScrubStart();
    onSeekTo((pct / 100) * safeDuration);
  };

  const handleBarPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (safeDuration <= 0) return;
    const pct = getPctFromClientX(e.clientX);
    setHoverPct(pct);
    setHoverTime((pct / 100) * safeDuration);
    if (draggingPct !== null) {
      setDraggingPct(pct);
      onSeekTo((pct / 100) * safeDuration);
    }
  };

  const handleBarPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (draggingPct !== null) {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      const pct = getPctFromClientX(e.clientX);
      if (safeDuration > 0) {
        onSeekTo((pct / 100) * safeDuration);
      }
      setDraggingPct(null);
      setHoverTime(null);
      onScrubEnd();
    }
  };

  const effectiveVol = muted ? 0 : volume;
  const VolumeIcon = effectiveVol <= 0.001 ? VolumeX : effectiveVol < 0.5 ? Volume1 : Volume2;

  const getVolFromClientX = (clientX: number): number => {
    const el = volumeBarRef.current;
    if (!el) return effectiveVol;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return effectiveVol;
    return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
  };

  const handleVolPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDraggingVol(true);
    onChangeVolume(getVolFromClientX(e.clientX));
  };

  const handleVolPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingVol) return;
    e.stopPropagation();
    onChangeVolume(getVolFromClientX(e.clientX));
  };

  const handleVolPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingVol) return;
    e.stopPropagation();
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setDraggingVol(false);
  };

  return (
    <div
      data-no-lightbox-swipe="true"
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      className={`absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/90 via-black/55 to-transparent px-2.5 pb-2 pt-8 transition-opacity duration-250 sm:px-4 sm:pb-3 sm:pt-10 ${
        visible ? "opacity-100" : "pointer-events-none opacity-0"
      }`}
    >
      {/* Scrub / Progress Bar */}
      <div
        ref={trackBarRef}
        role="slider"
        tabIndex={0}
        aria-label="Posisi video"
        aria-valuemin={0}
        aria-valuemax={Math.floor(safeDuration)}
        aria-valuenow={Math.floor(currentTime)}
        onPointerDown={handleBarPointerDown}
        onPointerMove={handleBarPointerMove}
        onPointerUp={handleBarPointerUp}
        onPointerCancel={handleBarPointerUp}
        onPointerLeave={() => {
          if (draggingPct === null) setHoverTime(null);
        }}
        className="group/scrub relative flex h-6 cursor-pointer touch-none items-center"
      >
        {/* Hover / Drag Time Tooltip */}
        {hoverTime !== null && safeDuration > 0 && (
          <div
            style={{
              left: `${Math.min(94, Math.max(6, hoverPct))}%`,
            }}
            className="pointer-events-none absolute -top-7 -translate-x-1/2 rounded-md border border-white/15 bg-black/85 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-white shadow-lg backdrop-blur-md"
          >
            {formatVideoTimestamp(hoverTime)}
          </div>
        )}

        {/* Track Rail */}
        <div className="relative h-1 w-full rounded-full bg-white/25 transition-[height] duration-150 group-hover/scrub:h-1.5">
          {/* Buffered Bar */}
          <div
            className="absolute inset-y-0 left-0 rounded-full bg-white/35"
            style={{ width: `${bufferedPct}%` }}
          />
          {/* Played Bar */}
          <div
            className="absolute inset-y-0 left-0 rounded-full bg-[var(--accent)]"
            style={{ width: `${playedPct}%` }}
          />
          {/* Scrubber Thumb */}
          <div
            style={{ left: `${playedPct}%` }}
            className={`absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow-md ring-2 ring-[var(--accent)] transition-transform duration-150 ${
              draggingPct !== null
                ? "scale-125"
                : "scale-90 sm:scale-0 sm:group-hover/scrub:scale-100"
            }`}
          />
        </div>
      </div>

      {/* Controls Row */}
      <div className="mt-0.5 flex items-center justify-between gap-1.5 text-white">
        {/* Left: Play/Pause, -10/+10, Volume, Time */}
        <div className="flex min-w-0 items-center gap-0.5 sm:gap-1.5">
          <button
            type="button"
            onClick={onTogglePlay}
            title={isPlaying ? "Jeda (Spasi / K)" : "Putar (Spasi / K)"}
            aria-label={isPlaying ? "Jeda" : "Putar"}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-white transition-colors hover:bg-white/15 active:scale-95 sm:h-9 sm:w-9"
          >
            {isPlaying ? (
              <Pause className="h-4 w-4 fill-current sm:h-[18px] sm:w-[18px]" strokeWidth={2} />
            ) : (
              <Play className="h-4 w-4 fill-current sm:h-[18px] sm:w-[18px]" strokeWidth={2} />
            )}
          </button>

          <button
            type="button"
            onClick={() => onSkipBy(-10)}
            title="Mundur 10 detik (J)"
            aria-label="Mundur 10 detik"
            className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-full text-white/90 transition-colors hover:bg-white/15 hover:text-white active:scale-95 sm:flex sm:h-9 sm:w-9"
          >
            <RotateCcw className="h-4 w-4" strokeWidth={2} />
          </button>

          <button
            type="button"
            onClick={() => onSkipBy(10)}
            title="Maju 10 detik (L)"
            aria-label="Maju 10 detik"
            className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-full text-white/90 transition-colors hover:bg-white/15 hover:text-white active:scale-95 sm:flex sm:h-9 sm:w-9"
          >
            <RotateCw className="h-4 w-4" strokeWidth={2} />
          </button>

          {/* Volume */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onToggleMute}
              title={muted || effectiveVol <= 0 ? "Nyalakan suara (M)" : "Bisukan (M)"}
              aria-label={muted || effectiveVol <= 0 ? "Nyalakan suara" : "Bisukan"}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-white/90 transition-colors hover:bg-white/15 hover:text-white sm:h-9 sm:w-9"
            >
              <VolumeIcon className="h-4 w-4 sm:h-[18px] sm:w-[18px]" strokeWidth={2} />
            </button>

            {!isIos && (
              <div
                ref={volumeBarRef}
                role="slider"
                tabIndex={0}
                aria-label="Volume"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(effectiveVol * 100)}
                title={`Volume ${Math.round(effectiveVol * 100)}%`}
                onPointerDown={handleVolPointerDown}
                onPointerMove={handleVolPointerMove}
                onPointerUp={handleVolPointerUp}
                onPointerCancel={handleVolPointerUp}
                className="group/volbar relative hidden h-8 w-20 cursor-pointer touch-none items-center px-1 sm:flex md:w-24"
              >
                <div className="relative h-1 w-full rounded-full bg-white/30 transition-[height] duration-150 group-hover/volbar:h-1.5">
                  <div
                    className="absolute inset-y-0 left-0 rounded-full bg-white"
                    style={{ width: `${Math.round(effectiveVol * 100)}%` }}
                  />
                  <div
                    style={{ left: `${Math.round(effectiveVol * 100)}%` }}
                    className={`absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow transition-transform duration-150 ${
                      draggingVol ? "scale-125" : "scale-100 group-hover/volbar:scale-115"
                    }`}
                  />
                </div>
              </div>
            )}
          </div>

          {/* Timestamp */}
          <button
            type="button"
            onClick={() => setShowRemaining((v) => !v)}
            title="Klik untuk tampilkan sisa waktu"
            className="ml-0.5 truncate rounded-lg px-1.5 py-1 text-[11px] font-medium tabular-nums text-white/90 transition-colors hover:bg-white/10 sm:text-xs"
          >
            {formatVideoTimestamp(currentTime)}
            <span className="mx-1 text-white/45">/</span>
            <span className="text-white/75">
              {showRemaining && safeDuration > 0
                ? `-${formatVideoTimestamp(Math.max(0, safeDuration - currentTime))}`
                : formatVideoTimestamp(safeDuration)}
            </span>
          </button>
        </div>

        {/* Right: Speed, CC/Audio, PiP, Fullscreen */}
        <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
          {/* Speed selector */}
          <div ref={speedMenuRef} className="relative">
            <button
              type="button"
              onClick={() => setSpeedOpen((v) => !v)}
              title="Kecepatan putar (< / >)"
              aria-label="Kecepatan putar"
              aria-expanded={speedOpen}
              className={`inline-flex h-8 items-center gap-1 rounded-full px-2 text-[11px] font-semibold tabular-nums transition-colors sm:h-9 sm:px-2.5 sm:text-xs ${
                playbackRate !== 1 || speedOpen
                  ? "bg-white/20 text-white"
                  : "text-white/90 hover:bg-white/15 hover:text-white"
              }`}
            >
              <Gauge className="h-3.5 w-3.5 sm:hidden" strokeWidth={2} />
              <span>{playbackRate}×</span>
            </button>

            {speedOpen && (
              <>
                <div
                  onClick={() => setSpeedOpen(false)}
                  className="fixed inset-0 z-40 bg-black/45 sm:hidden"
                />
                <div className="fixed inset-x-3 bottom-[calc(0.75rem+env(safe-area-inset-bottom))] z-50 mx-auto max-w-xs overflow-hidden rounded-2xl border border-white/15 bg-zinc-950/95 p-1.5 text-white shadow-2xl backdrop-blur-2xl sm:absolute sm:inset-x-auto sm:bottom-full sm:right-0 sm:mb-2 sm:w-36">
                  <div className="px-2.5 pb-1 pt-1 text-[11px] font-semibold uppercase tracking-wider text-white/50">
                    Kecepatan
                  </div>
                  {PLAYBACK_SPEEDS.map((spd) => {
                    const active = playbackRate === spd;
                    return (
                      <button
                        key={spd}
                        type="button"
                        onClick={() => {
                          onChangePlaybackRate(spd);
                          setSpeedOpen(false);
                        }}
                        className="flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-xs transition-colors hover:bg-white/10"
                      >
                        <span className={active ? "font-semibold text-white" : "text-white/80"}>
                          {spd === 1 ? "Normal (1×)" : `${spd}×`}
                        </span>
                        {active && (
                          <Check className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={2.4} />
                        )}
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </div>

          {/* CC & Audio Menu */}
          <VideoTrackMenu
            subtitles={subtitles}
            audioTracks={audioTracks}
            activeSubtitle={activeSubtitle}
            loadingSubtitle={loadingSubtitle}
            loadingAudio={loadingAudio}
            activeAudioIndex={activeAudioIndex}
            subtitleStyle={subtitleStyle}
            placement="up"
            variant="bar"
            onSelectOff={onSelectSubtitleOff}
            onSelectEmbeddedSubtitle={onSelectEmbeddedSubtitle}
            onPickLocalSubtitle={onPickLocalSubtitle}
            onSelectAudioTrack={onSelectAudioTrack}
            onChangeSubtitleStyle={onChangeSubtitleStyle}
            onOpenChange={setTrackMenuOpen}
          />

          {/* Picture-in-Picture */}
          {canPiP && (
            <button
              type="button"
              onClick={onTogglePiP}
              title={isPiP ? "Keluar Picture-in-Picture (P)" : "Picture-in-Picture (P)"}
              aria-label="Picture-in-Picture"
              className={`hidden h-8 w-8 items-center justify-center rounded-full transition-colors sm:flex sm:h-9 sm:w-9 ${
                isPiP
                  ? "bg-[var(--accent)] text-white"
                  : "text-white/90 hover:bg-white/15 hover:text-white"
              }`}
            >
              <PictureInPicture2 className="h-4 w-4 sm:h-[18px] sm:w-[18px]" strokeWidth={2} />
            </button>
          )}

          {/* Fullscreen */}
          <button
            type="button"
            onClick={onToggleFullscreen}
            title={isFullscreen ? "Keluar layar penuh (F)" : "Layar penuh (F)"}
            aria-label={isFullscreen ? "Keluar layar penuh" : "Layar penuh"}
            className="flex h-8 w-8 items-center justify-center rounded-full text-white/90 transition-colors hover:bg-white/15 hover:text-white active:scale-95 sm:h-9 sm:w-9"
          >
            {isFullscreen ? (
              <Minimize2 className="h-4 w-4 sm:h-[18px] sm:w-[18px]" strokeWidth={2} />
            ) : (
              <Maximize2 className="h-4 w-4 sm:h-[18px] sm:w-[18px]" strokeWidth={2} />
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
