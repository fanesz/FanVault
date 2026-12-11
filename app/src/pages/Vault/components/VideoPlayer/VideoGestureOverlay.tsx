import type React from "react";
import { useEffect, useRef, useState } from "react";
import {
  FastForward,
  Loader2,
  Pause,
  Play,
  Rewind,
  RotateCcw,
  RotateCw,
} from "lucide-react";

export interface HudToastState {
  id: number;
  label: string;
}

interface VideoGestureOverlayProps {
  isPlaying: boolean;
  isBuffering: boolean;
  controlsVisible: boolean;
  isHoldSpeedActive: boolean;
  hudToast: HudToastState | null;
  seekFeedback: { side: "left" | "right"; totalSec: number; key: number } | null;
  onTogglePlay: () => void;
  onToggleFullscreen: () => void;
  onToggleHud: () => void;
  onSkipBy: (deltaSec: number, fromGesture?: boolean) => void;
  onHoldSpeedStart: () => void;
  onHoldSpeedEnd: () => void;
}

const LONG_PRESS_DELAY_MS = 450;
const DOUBLE_TAP_WINDOW_MS = 270;
const LONG_PRESS_MOVE_TOLERANCE_PX = 12;

export function VideoGestureOverlay({
  isPlaying,
  isBuffering,
  controlsVisible,
  isHoldSpeedActive,
  hudToast,
  seekFeedback,
  onTogglePlay,
  onToggleFullscreen,
  onToggleHud,
  onSkipBy,
  onHoldSpeedStart,
  onHoldSpeedEnd,
}: VideoGestureOverlayProps) {
  const [pulseIcon, setPulseIcon] = useState<{ kind: "play" | "pause"; key: number } | null>(null);

  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const singleTapTimerRef = useRef<number | null>(null);
  const holdActiveRef = useRef(false);
  const pointerDownPosRef = useRef<{ x: number; y: number; time: number; type: string } | null>(
    null
  );
  const lastTouchTapRef = useRef<{ time: number; side: "left" | "center" | "right" } | null>(null);
  const pulseTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (longPressTimerRef.current !== null) window.clearTimeout(longPressTimerRef.current);
      if (singleTapTimerRef.current !== null) window.clearTimeout(singleTapTimerRef.current);
      if (pulseTimerRef.current !== null) window.clearTimeout(pulseTimerRef.current);
    };
  }, []);

  const triggerPlayPulse = (willPlay: boolean) => {
    if (pulseTimerRef.current !== null) window.clearTimeout(pulseTimerRef.current);
    setPulseIcon({ kind: willPlay ? "play" : "pause", key: Date.now() });
    pulseTimerRef.current = window.setTimeout(() => {
      pulseTimerRef.current = null;
      setPulseIcon(null);
    }, 520);
  };

  const clearLongPressTimer = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const endHoldIfNeeded = () => {
    clearLongPressTimer();
    if (holdActiveRef.current) {
      holdActiveRef.current = false;
      onHoldSpeedEnd();
      return true;
    }
    return false;
  };

  const getTapZone = (clientX: number): "left" | "center" | "right" => {
    const rect = surfaceRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return "center";
    const ratio = (clientX - rect.left) / rect.width;
    if (ratio < 0.35) return "left";
    if (ratio > 0.65) return "right";
    return "center";
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    pointerDownPosRef.current = {
      x: e.clientX,
      y: e.clientY,
      time: Date.now(),
      type: e.pointerType,
    };

    clearLongPressTimer();
    longPressTimerRef.current = window.setTimeout(() => {
      longPressTimerRef.current = null;
      holdActiveRef.current = true;
      if (singleTapTimerRef.current !== null) {
        window.clearTimeout(singleTapTimerRef.current);
        singleTapTimerRef.current = null;
      }
      onHoldSpeedStart();
    }, LONG_PRESS_DELAY_MS);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const start = pointerDownPosRef.current;
    if (!start || holdActiveRef.current) return;
    if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > LONG_PRESS_MOVE_TOLERANCE_PX) {
      clearLongPressTimer();
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const wasHolding = endHoldIfNeeded();
    const start = pointerDownPosRef.current;
    pointerDownPosRef.current = null;

    if (wasHolding || !start) return;
    if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > LONG_PRESS_MOVE_TOLERANCE_PX) {
      return;
    }

    if (e.pointerType === "touch") {
      const now = Date.now();
      const zone = getTapZone(e.clientX);
      const prev = lastTouchTapRef.current;

      if (prev && now - prev.time <= DOUBLE_TAP_WINDOW_MS && prev.side === zone) {
        if (singleTapTimerRef.current !== null) {
          window.clearTimeout(singleTapTimerRef.current);
          singleTapTimerRef.current = null;
        }
        // Keep the double-tap window alive for rapid consecutive taps (-20s, -30s...)
        lastTouchTapRef.current = { time: now, side: zone };
        if (zone === "left") {
          onSkipBy(-10, true);
        } else if (zone === "right") {
          onSkipBy(10, true);
        } else {
          triggerPlayPulse(!isPlaying);
          onTogglePlay();
        }
        return;
      }

      lastTouchTapRef.current = { time: now, side: zone };
      if (singleTapTimerRef.current !== null) {
        window.clearTimeout(singleTapTimerRef.current);
      }
      singleTapTimerRef.current = window.setTimeout(() => {
        singleTapTimerRef.current = null;
        lastTouchTapRef.current = null;
        onToggleHud();
      }, DOUBLE_TAP_WINDOW_MS);
      return;
    }

    // Mouse: single-click toggles play/pause (debounced for double-click fullscreen)
    if (e.detail >= 2) {
      if (singleTapTimerRef.current !== null) {
        window.clearTimeout(singleTapTimerRef.current);
        singleTapTimerRef.current = null;
      }
      onToggleFullscreen();
      return;
    }

    if (singleTapTimerRef.current !== null) {
      window.clearTimeout(singleTapTimerRef.current);
    }
    singleTapTimerRef.current = window.setTimeout(() => {
      singleTapTimerRef.current = null;
      triggerPlayPulse(!isPlaying);
      onTogglePlay();
    }, 190);
  };

  const handlePointerCancel = () => {
    endHoldIfNeeded();
    pointerDownPosRef.current = null;
  };

  return (
    <div
      ref={surfaceRef}
      data-no-lightbox-swipe="true"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      onContextMenu={(e) => {
        // Prevent mobile long-press context menu from interrupting 2x speed hold
        if (holdActiveRef.current) e.preventDefault();
      }}
      className="absolute inset-0 z-10 select-none"
    >
      {/* Top-center 2x Hold Speed Pill */}
      {isHoldSpeedActive && (
        <div className="pointer-events-none absolute left-1/2 top-3 z-20 flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-white/20 bg-black/75 px-3.5 py-1.5 text-xs font-semibold text-white shadow-xl backdrop-blur-xl">
          <span>2×</span>
          <FastForward className="h-3.5 w-3.5 fill-current text-[var(--accent)]" />
        </div>
      )}

      {/* Brief Keyboard HUD Toast (Volume / Speed / Subtitle) */}
      {!isHoldSpeedActive && hudToast && (
        <div
          key={hudToast.id}
          className="pointer-events-none absolute left-1/2 top-1/4 z-20 -translate-x-1/2 rounded-full border border-white/15 bg-black/75 px-4 py-1.5 text-xs font-semibold tabular-nums text-white shadow-xl backdrop-blur-xl"
        >
          {hudToast.label}
        </div>
      )}

      {/* Left / Right Double-Tap or Keyboard Skip Ripple Feedback */}
      {seekFeedback && seekFeedback.side === "left" && (
        <div
          key={`left-${seekFeedback.key}`}
          className="pointer-events-none absolute inset-y-0 left-0 z-20 flex w-[38%] flex-col items-center justify-center rounded-r-[48%] bg-white/10 text-white backdrop-blur-[1px]"
        >
          <div className="flex flex-col items-center gap-1">
            <Rewind className="h-7 w-7 fill-current drop-shadow" strokeWidth={1.8} />
            <span className="text-xs font-semibold tabular-nums drop-shadow">
              -{Math.abs(seekFeedback.totalSec)} detik
            </span>
          </div>
        </div>
      )}

      {seekFeedback && seekFeedback.side === "right" && (
        <div
          key={`right-${seekFeedback.key}`}
          className="pointer-events-none absolute inset-y-0 right-0 z-20 flex w-[38%] flex-col items-center justify-center rounded-l-[48%] bg-white/10 text-white backdrop-blur-[1px]"
        >
          <div className="flex flex-col items-center gap-1">
            <FastForward className="h-7 w-7 fill-current drop-shadow" strokeWidth={1.8} />
            <span className="text-xs font-semibold tabular-nums drop-shadow">
              +{Math.abs(seekFeedback.totalSec)} detik
            </span>
          </div>
        </div>
      )}

      {/* Center Buffering Spinner */}
      {isBuffering && (
        <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-black/60 backdrop-blur-md">
            <Loader2 className="h-6 w-6 animate-spin text-white" strokeWidth={2.2} />
          </div>
        </div>
      )}

      {/* Center Play/Pause Pulse Icon (Desktop) */}
      {!isBuffering && pulseIcon && (
        <div
          key={pulseIcon.key}
          className="pointer-events-none absolute inset-0 z-20 hidden items-center justify-center sm:flex"
        >
          <div className="flex h-14 w-14 items-center justify-center rounded-full bg-black/60 text-white shadow-2xl backdrop-blur-md">
            {pulseIcon.kind === "play" ? (
              <Play className="ml-0.5 h-7 w-7 fill-current" />
            ) : (
              <Pause className="h-7 w-7 fill-current" />
            )}
          </div>
        </div>
      )}

      {/* Mobile Center Controls (YouTube Mobile style: -10s | Play/Pause | +10s) */}
      {!isBuffering && controlsVisible && !isHoldSpeedActive && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          onPointerUp={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          className="absolute inset-0 z-15 flex items-center justify-center gap-7 sm:hidden"
        >
          <button
            type="button"
            onClick={() => onSkipBy(-10, true)}
            aria-label="Mundur 10 detik"
            className="flex h-11 w-11 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-md transition-transform active:scale-90"
          >
            <RotateCcw className="h-5 w-5" strokeWidth={2} />
          </button>

          <button
            type="button"
            onClick={onTogglePlay}
            aria-label={isPlaying ? "Jeda" : "Putar"}
            className="flex h-14 w-14 items-center justify-center rounded-full bg-black/65 text-white shadow-xl backdrop-blur-md transition-transform active:scale-90"
          >
            {isPlaying ? (
              <Pause className="h-7 w-7 fill-current" strokeWidth={2} />
            ) : (
              <Play className="ml-0.5 h-7 w-7 fill-current" strokeWidth={2} />
            )}
          </button>

          <button
            type="button"
            onClick={() => onSkipBy(10, true)}
            aria-label="Maju 10 detik"
            className="flex h-11 w-11 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-md transition-transform active:scale-90"
          >
            <RotateCw className="h-5 w-5" strokeWidth={2} />
          </button>
        </div>
      )}
    </div>
  );
}
