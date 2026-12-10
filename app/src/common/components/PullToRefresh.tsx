import { useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";

const DEFAULT_THRESHOLD = 58;
const MAX_PULL_DISTANCE = 84;
const ENGAGE_OFFSET_PX = 10;

export interface UsePullToRefreshOptions {
  onRefresh: () => Promise<void> | void;
  disabled?: boolean;
  threshold?: number;
}

export interface PullToRefreshState {
  pullDistance: number;
  threshold: number;
  isRefreshing: boolean;
}

function hasScrolledAncestor(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  let el: HTMLElement | null = target;
  while (el && el !== document.body && el !== document.documentElement) {
    if (el.scrollTop > 0 && el.scrollHeight > el.clientHeight) {
      return true;
    }
    el = el.parentElement;
  }
  return false;
}

// eslint-disable-next-line react-refresh/only-export-components
export function usePullToRefresh({
  onRefresh,
  disabled = false,
  threshold = DEFAULT_THRESHOLD,
}: UsePullToRefreshOptions): PullToRefreshState {
  const [pullDistance, setPullDistance] = useState(0);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const onRefreshRef = useRef(onRefresh);
  onRefreshRef.current = onRefresh;

  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;

  const isRefreshingRef = useRef(isRefreshing);
  isRefreshingRef.current = isRefreshing;

  const pullDistanceRef = useRef(0);

  useEffect(() => {
    if (disabled && !isRefreshingRef.current && pullDistanceRef.current !== 0) {
      pullDistanceRef.current = 0;
      setPullDistance(0);
    }
  }, [disabled]);

  useEffect(() => {
    let tracking = false;
    let engaged = false;
    let startX = 0;
    let startY = 0;
    let unmounted = false;

    const resetPull = () => {
      tracking = false;
      engaged = false;
      if (pullDistanceRef.current !== 0) {
        pullDistanceRef.current = 0;
        setPullDistance(0);
      }
    };

    const handleTouchStart = (e: TouchEvent) => {
      if (
        disabledRef.current ||
        isRefreshingRef.current ||
        e.touches.length !== 1 ||
        window.scrollY > 0 ||
        hasScrolledAncestor(e.target)
      ) {
        tracking = false;
        engaged = false;
        return;
      }

      const touch = e.touches[0];
      startX = touch.clientX;
      startY = touch.clientY;
      tracking = true;
      engaged = false;
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (!tracking) return;

      if (disabledRef.current || isRefreshingRef.current || e.touches.length !== 1) {
        resetPull();
        return;
      }

      if (window.scrollY > 0 && !engaged) {
        resetPull();
        return;
      }

      const touch = e.touches[0];
      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;

      if (!engaged) {
        if (dy <= 0 || Math.abs(dx) > dy * 0.85) {
          resetPull();
          return;
        }
        if (dy < ENGAGE_OFFSET_PX) {
          return;
        }
        if (window.scrollY > 0) {
          resetPull();
          return;
        }
        engaged = true;
      }

      if (dy <= ENGAGE_OFFSET_PX) {
        pullDistanceRef.current = 0;
        setPullDistance(0);
        return;
      }

      if (e.cancelable) {
        e.preventDefault();
      }

      const rawPull = dy - ENGAGE_OFFSET_PX;
      const damped = Math.min(
        MAX_PULL_DISTANCE,
        MAX_PULL_DISTANCE * (1 - Math.exp(-rawPull / 135))
      );
      pullDistanceRef.current = damped;
      setPullDistance(damped);
    };

    const handleTouchEnd = (e: TouchEvent) => {
      if (!tracking) return;
      const wasEngaged = engaged;
      const distance = pullDistanceRef.current;
      tracking = false;
      engaged = false;

      if (!wasEngaged) {
        if (distance !== 0) {
          pullDistanceRef.current = 0;
          setPullDistance(0);
        }
        return;
      }

      if (
        e.type === "touchend" &&
        !disabledRef.current &&
        !isRefreshingRef.current &&
        distance >= threshold
      ) {
        isRefreshingRef.current = true;
        setIsRefreshing(true);
        pullDistanceRef.current = threshold;
        setPullDistance(threshold);

        void Promise.resolve(onRefreshRef.current())
          .catch(() => undefined)
          .finally(() => {
            if (unmounted) return;
            isRefreshingRef.current = false;
            setIsRefreshing(false);
            pullDistanceRef.current = 0;
            setPullDistance(0);
          });
      } else {
        pullDistanceRef.current = 0;
        setPullDistance(0);
      }
    };

    window.addEventListener("touchstart", handleTouchStart, { passive: true });
    window.addEventListener("touchmove", handleTouchMove, { passive: false });
    window.addEventListener("touchend", handleTouchEnd, { passive: true });
    window.addEventListener("touchcancel", handleTouchEnd, { passive: true });

    return () => {
      unmounted = true;
      window.removeEventListener("touchstart", handleTouchStart);
      window.removeEventListener("touchmove", handleTouchMove);
      window.removeEventListener("touchend", handleTouchEnd);
      window.removeEventListener("touchcancel", handleTouchEnd);
    };
  }, [threshold]);

  return { pullDistance, threshold, isRefreshing };
}

export interface PullToRefreshIndicatorProps {
  pullDistance: number;
  threshold: number;
  isRefreshing: boolean;
}

export function PullToRefreshIndicator({
  pullDistance,
  threshold,
  isRefreshing,
}: PullToRefreshIndicatorProps) {
  const visible = isRefreshing || pullDistance > 2;
  const progress = Math.min(1, Math.max(0, pullDistance / Math.max(1, threshold)));
  const isReady = pullDistance >= threshold;
  const rotationDeg = Math.min(270, progress * 210);
  const translateY = isRefreshing ? 12 : Math.max(-10, pullDistance * 0.45 - 12);

  const label = isRefreshing
    ? "Menyegarkan..."
    : isReady
      ? "Lepas untuk segarkan"
      : "Tarik untuk segarkan";

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          role="status"
          aria-live="polite"
          initial={{ opacity: 0, y: -16, scale: 0.92 }}
          animate={{
            opacity: isRefreshing ? 1 : Math.min(1, progress * 1.45),
            y: translateY,
            scale: isRefreshing || isReady ? 1 : 0.94 + progress * 0.06,
          }}
          exit={{ opacity: 0, y: -16, scale: 0.92 }}
          transition={{ type: "spring", stiffness: 380, damping: 30, mass: 0.75 }}
          className="pointer-events-none fixed inset-x-0 top-[calc(3.75rem+env(safe-area-inset-top))] z-40 flex justify-center px-4"
        >
          <div className="glass-dock inline-flex items-center gap-2 rounded-full px-3.5 py-2 text-xs font-medium text-[var(--ink)] shadow-lg">
            <span
              className={`flex h-5 w-5 items-center justify-center rounded-full ${
                isRefreshing || isReady
                  ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                  : "bg-[var(--bg-subtle)] text-[var(--ink-secondary)]"
              }`}
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isRefreshing ? "animate-spin" : ""}`}
                style={isRefreshing ? undefined : { transform: `rotate(${rotationDeg}deg)` }}
                strokeWidth={2}
              />
            </span>
            <span>{label}</span>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
