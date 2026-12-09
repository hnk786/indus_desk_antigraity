import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export type PopoverPlacement = 'bottom-start' | 'bottom-end' | 'right-start' | 'right-end';

interface FloatingPopoverProps {
  open: boolean;
  anchorEl: HTMLElement | null;
  onClose: () => void;
  placement?: PopoverPlacement;
  offset?: number;
  className?: string;
  children: React.ReactNode;
}

/**
 * Viewport-anchored portal popover that escapes `overflow-x-auto` / `overflow-hidden`
 * toolbars and scrollable panels so menus never clip or render behind chart canvases.
 * Automatically mounts inside `document.fullscreenElement` when terminal fullscreen is active.
 */
export const FloatingPopover: React.FC<FloatingPopoverProps> = ({
  open,
  anchorEl,
  onClose,
  placement = 'bottom-start',
  offset = 6,
  className = '',
  children,
}) => {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [coords, setCoords] = useState<{ top: number; left: number; ready: boolean }>({
    top: -9999,
    left: -9999,
    ready: false,
  });

  const updatePosition = () => {
    if (!open || !anchorEl) return;
    const rect = anchorEl.getBoundingClientRect();
    const panel = panelRef.current;
    const panelW = panel?.offsetWidth || 220;
    const panelH = panel?.offsetHeight || 180;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const pad = 8;

    let top = rect.bottom + offset;
    let left = rect.left;

    if (placement === 'bottom-end') {
      left = rect.right - panelW;
      if (top + panelH > vh - pad && rect.top - offset - panelH >= pad) {
        top = rect.top - offset - panelH;
      }
    } else if (placement === 'right-start' || placement === 'right-end') {
      left = rect.right + offset;
      top = placement === 'right-end' ? rect.bottom - panelH : rect.top;
      if (left + panelW > vw - pad && rect.left - offset - panelW >= pad) {
        left = rect.left - offset - panelW;
      }
    } else {
      // bottom-start
      if (top + panelH > vh - pad && rect.top - offset - panelH >= pad) {
        top = rect.top - offset - panelH;
      }
    }

    // Clamp cleanly inside viewport bounds
    left = Math.max(pad, Math.min(vw - panelW - pad, left));
    top = Math.max(pad, Math.min(vh - panelH - pad, top));

    setCoords({ top, left, ready: true });
  };

  useLayoutEffect(() => {
    if (!open || !anchorEl) {
      setCoords((prev) => (prev.ready ? { top: -9999, left: -9999, ready: false } : prev));
      return;
    }
    updatePosition();
    const raf = window.requestAnimationFrame(updatePosition);
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [open, anchorEl, placement, offset]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open || !anchorEl || typeof document === 'undefined') return null;

  const portalRoot = (document.fullscreenElement as HTMLElement | null) ?? document.body;

  return createPortal(
    <>
      {/* Transparent click-outside backdrop above canvas, below popover */}
      <div
        className="fixed inset-0 z-[139]"
        onMouseDown={(e) => {
          e.stopPropagation();
          onClose();
        }}
        aria-hidden="true"
      />
      <div
        ref={panelRef}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        style={{
          position: 'fixed',
          top: coords.top,
          left: coords.left,
          opacity: coords.ready ? 1 : 0,
        }}
        className={`z-[140] bg-nv-surface border border-nv-border-strong rounded-lg shadow-2xl ${className}`}
      >
        {children}
      </div>
    </>,
    portalRoot
  );
};
