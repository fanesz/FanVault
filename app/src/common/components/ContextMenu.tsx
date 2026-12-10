import type React from "react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";

export interface ContextMenuItem {
  id: string;
  label: string;
  icon?: React.ReactNode;
  variant?: "default" | "danger";
  dividerBefore?: boolean;
  disabled?: boolean;
  onSelect: () => void;
}

export interface ContextMenuProps {
  open: boolean;
  x: number;
  y: number;
  align?: "left" | "right";
  anchorTop?: number;
  triggerId?: string;
  items: ContextMenuItem[];
  onClose: () => void;
  ariaLabel?: string;
}

const VIEWPORT_MARGIN = 8;

export function ContextMenu({
  open,
  x,
  y,
  align = "left",
  anchorTop,
  triggerId,
  items,
  onClose,
  ariaLabel = "Menu konteks",
}: ContextMenuProps) {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [coords, setCoords] = useState<{ left: number; top: number }>({
    left: x,
    top: y,
  });

  // Measure actual rendered menu dimensions and clamp strictly inside viewport before paint
  useLayoutEffect(() => {
    if (!open) return;
    const el = menuRef.current;
    if (!el) return;

    const rect = el.getBoundingClientRect();
    const width = el.offsetWidth || rect.width;
    const height = el.offsetHeight || rect.height;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let left = align === "right" ? x - width : x;
    if (align === "left" && left + width > vw - VIEWPORT_MARGIN) {
      left = x - width;
    }
    left = Math.max(VIEWPORT_MARGIN, Math.min(left, vw - width - VIEWPORT_MARGIN));

    let top = y;
    if (top + height > vh - VIEWPORT_MARGIN) {
      top = anchorTop !== undefined ? anchorTop - height - 4 : y - height;
    }
    top = Math.max(VIEWPORT_MARGIN, Math.min(top, vh - height - VIEWPORT_MARGIN));

    setCoords({ left: Math.round(left), top: Math.round(top) });
  }, [open, x, y, align, anchorTop, items.length]);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && menuRef.current?.contains(target)) return;
      if (
        triggerId &&
        target?.closest(`[data-context-menu-trigger="${triggerId}"]`)
      ) {
        return;
      }
      onClose();
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };

    const handleScroll = (e: Event) => {
      if (
        menuRef.current &&
        e.target instanceof Node &&
        menuRef.current.contains(e.target)
      ) {
        return;
      }
      onClose();
    };

    const handleResize = () => {
      onClose();
    };

    window.addEventListener("pointerdown", handlePointerDown, true);
    window.addEventListener("keydown", handleKeyDown, true);
    window.addEventListener("scroll", handleScroll, { capture: true, passive: true });
    window.addEventListener("resize", handleResize, { passive: true });

    return () => {
      window.removeEventListener("pointerdown", handlePointerDown, true);
      window.removeEventListener("keydown", handleKeyDown, true);
      window.removeEventListener("scroll", handleScroll, true);
      window.removeEventListener("resize", handleResize);
    };
  }, [open, onClose, triggerId]);

  if (typeof document === "undefined") return null;

  return createPortal(
    <AnimatePresence>
      {open && items.length > 0 && (
        <motion.div
          key="context-menu"
          ref={menuRef}
          role="menu"
          aria-label={ariaLabel}
          initial={{ opacity: 0, scale: 0.96, y: -4 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.96, y: -4 }}
          transition={{ type: "spring", stiffness: 460, damping: 32, mass: 0.7 }}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
          style={{
            left: `${coords.left}px`,
            top: `${coords.top}px`,
          }}
          className="glass-dock fixed z-[90] min-w-48 max-w-64 origin-top rounded-2xl p-1.5 shadow-xl"
        >
          {items.map((item, idx) => {
            const isDanger = item.variant === "danger";
            return (
              <div key={item.id}>
                {item.dividerBefore && idx > 0 && (
                  <div className="my-1 border-t border-[var(--border)]" />
                )}
                <button
                  type="button"
                  role="menuitem"
                  disabled={item.disabled}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (item.disabled) return;
                    onClose();
                    item.onSelect();
                  }}
                  className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm transition-colors disabled:opacity-45 ${
                    isDanger
                      ? "font-medium text-[var(--danger)] hover:bg-[var(--danger-soft)]"
                      : "font-normal text-[var(--ink)] hover:bg-[var(--bg-subtle)]"
                  }`}
                >
                  {item.icon && <span className="shrink-0">{item.icon}</span>}
                  <span className="truncate">{item.label}</span>
                </button>
              </div>
            );
          })}
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
}
