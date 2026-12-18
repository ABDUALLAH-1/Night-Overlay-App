import { useCallback, useEffect, useState } from 'react';

/**
 * Passive by default: the overlay is drawn but takes no clicks and no focus,
 * so Roblox keeps the mouse and keyboard. It turns interactive only while the
 * player uses it: a menu they opened (`menuOpen`) or the "Use Overlay" key
 * (`requested`). Rust owns the window flags; this only says which mode.
 */
export function useOverlayMode(menuOpen: boolean) {
  const [requested, setRequested] = useState(false);
  const interactive = requested || menuOpen;

  useEffect(() => {
    window.nightosAPI?.setOverlayMode(interactive);
  }, [interactive]);

  const request = useCallback(() => setRequested(true), []);
  const release = useCallback(() => setRequested(false), []);

  return { interactive, requested, request, release };
}
