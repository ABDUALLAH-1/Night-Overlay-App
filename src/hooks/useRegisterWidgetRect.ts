import { useEffect, type RefObject } from 'react';

/**
 * useRegisterWidgetRect Hook
 * Automatically registers the bounding rectangle of an interactive widget with the
 * Electron main process OS-level cursor hit-test engine.
 * When the cursor is inside this box, the window becomes interactive;
 * when outside, the window is 100% click-through to the background game.
 */
export function useRegisterWidgetRect(
  id: string,
  isOpen: boolean,
  elementRef: RefObject<HTMLElement | null>,
  extraKey?: string | number
) {
  useEffect(() => {
    const api = window.electronAPI;
    if (!api?.registerWidgetRect || !api?.unregisterWidgetRect) return;

    if (!isOpen) {
      api.unregisterWidgetRect(id);
      return;
    }

    const updateRect = () => {
      const el = elementRef.current;
      if (!el) return;
      const box = el.getBoundingClientRect();
      if (box.width > 0 && box.height > 0) {
        api.registerWidgetRect({
          id,
          x: Math.round(box.left),
          y: Math.round(box.top),
          width: Math.round(box.width),
          height: Math.round(box.height),
        });
      }
    };

    // Initial update + small timeout to allow Framer Motion entrances
    updateRect();
    const t1 = setTimeout(updateRect, 50);
    const t2 = setTimeout(updateRect, 300);

    window.addEventListener('resize', updateRect);

    let observer: ResizeObserver | null = null;
    if (elementRef.current && typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(updateRect);
      observer.observe(elementRef.current);
    }

    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      window.removeEventListener('resize', updateRect);
      observer?.disconnect();
      api.unregisterWidgetRect(id);
    };
  }, [id, isOpen, elementRef, extraKey]);
}
