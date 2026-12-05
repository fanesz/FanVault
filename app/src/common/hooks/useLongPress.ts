import { useCallback, useRef } from "react";
import type React from "react";

interface UseLongPressOptions {
  delayMs?: number;
  moveThresholdPx?: number;
  onLongPress: (e: React.PointerEvent) => void;
  onClick?: (e: React.PointerEvent) => void;
}

export function useLongPress({
  delayMs = 400,
  moveThresholdPx = 10,
  onLongPress,
  onClick,
}: UseLongPressOptions) {
  const timerRef = useRef<number | null>(null);
  const startPosRef = useRef<{ x: number; y: number } | null>(null);
  const longPressFiredRef = useRef(false);
  const movedRef = useRef(false);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const cancel = useCallback(() => {
    clearTimer();
    startPosRef.current = null;
    movedRef.current = true;
  }, [clearTimer]);

  const onPointerDown = useCallback(
    (e: React.PointerEvent) => {
      if (e.button !== 0 && e.pointerType === "mouse") return;
      longPressFiredRef.current = false;
      movedRef.current = false;
      startPosRef.current = { x: e.clientX, y: e.clientY };

      clearTimer();
      // Only use long-press selection on touch/pen; mouse uses hover checkbox + HTML5 drag-and-drop
      if (e.pointerType !== "mouse") {
        timerRef.current = window.setTimeout(() => {
          longPressFiredRef.current = true;
          if (typeof navigator !== "undefined" && "vibrate" in navigator) {
            navigator.vibrate(15);
          }
          onLongPress(e);
        }, delayMs);
      }
    },
    [clearTimer, delayMs, onLongPress]
  );

  const onPointerMove = useCallback(
    (e: React.PointerEvent) => {
      if (!startPosRef.current) return;
      const dx = Math.abs(e.clientX - startPosRef.current.x);
      const dy = Math.abs(e.clientY - startPosRef.current.y);
      if (dx > moveThresholdPx || dy > moveThresholdPx) {
        movedRef.current = true;
        clearTimer();
      }
    },
    [clearTimer, moveThresholdPx]
  );

  const onPointerUp = useCallback(
    (e: React.PointerEvent) => {
      clearTimer();
      if (!startPosRef.current) return;
      if (!longPressFiredRef.current && !movedRef.current) {
        onClick?.(e);
      }
      startPosRef.current = null;
    },
    [clearTimer, onClick]
  );

  const onPointerCancel = useCallback(() => {
    clearTimer();
    startPosRef.current = null;
  }, [clearTimer]);

  return {
    cancel,
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel,
    },
  };
}
