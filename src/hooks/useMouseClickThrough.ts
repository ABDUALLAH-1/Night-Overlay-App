import { useEffect, useRef } from 'react';
import { isTauriEnvironment } from '@/lib/tauriApi';

/**
 * useMouseClickThrough Hook
 * High-performance, zero-latency mouse click-through controller for transparent overlays.
 *
 * Uses Chromium's mousemove forwarding ({ forward: true }) combined with
 * document.elementFromPoint() to achieve instantaneous detection:
 * - Inside any interactive widget/button/input/frame: sets setIgnoreMouseEvents(false)
 * - In empty transparent overlay space: sets setIgnoreMouseEvents(true, { forward: true })
 * - Direct clicks to the underlying game (Roblox) are never dropped or blocked.
 *
 * Inert under Tauri: the Rust hit-test loop owns click-through there, and a
 * second owner toggling the same window flag makes the two fight.
 */
export function useMouseClickThrough(isInGame: boolean) {
  const isIgnoringRef = useRef(false);

  useEffect(() => {
    if (isTauriEnvironment) return;
    const api = window.electronAPI;
    if (!api?.setIgnoreMouseEvents) return;

    if (!isInGame) {
      api.setIgnoreMouseEvents(false);
      isIgnoringRef.current = false;
      return;
    }

    // Default to click-through in game mode
    api.setIgnoreMouseEvents(true);
    isIgnoringRef.current = true;

    const isElementInteractive = (el: Element | null): boolean => {
      if (!el || el === document.documentElement || el === document.body) return false;

      const htmlEl = el as HTMLElement;
      // Check explicit data-interactive attribute
      if (htmlEl.dataset?.interactive === 'true') return true;
      if (htmlEl.closest?.('[data-interactive="true"]')) return true;

      // Check standard interactive tags
      if (htmlEl.closest?.('button, input, textarea, select, a, [role="button"], iframe')) return true;

      // Check computed pointer-events
      try {
        const style = window.getComputedStyle(htmlEl);
        if (
          style.pointerEvents === 'auto' &&
          htmlEl.id !== 'root' &&
          !htmlEl.classList.contains('pointer-events-none')
        ) {
          return true;
        }
      } catch {
        // Fallback safely
      }

      return false;
    };

    const handleMouseMove = (e: MouseEvent) => {
      const el = document.elementFromPoint(e.clientX, e.clientY);
      const isOverInteractive = isElementInteractive(el);

      if (isOverInteractive) {
        if (isIgnoringRef.current) {
          api.setIgnoreMouseEvents(false);
          isIgnoringRef.current = false;
        }
      } else {
        if (!isIgnoringRef.current) {
          api.setIgnoreMouseEvents(true);
          isIgnoringRef.current = true;
        }
      }
    };

    const handleMouseLeave = () => {
      if (!isIgnoringRef.current) {
        api.setIgnoreMouseEvents(true);
        isIgnoringRef.current = true;
      }
    };

    window.addEventListener('mousemove', handleMouseMove, { passive: true });
    document.addEventListener('mouseleave', handleMouseLeave);

    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseleave', handleMouseLeave);
    };
  }, [isInGame]);
}
