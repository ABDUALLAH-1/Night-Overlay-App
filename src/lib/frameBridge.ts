import { useCallback, useEffect, useRef, type RefObject, type SyntheticEvent } from 'react';
import { normalizeKey, settingsStore } from '@/lib/settingsStore';

/**
 * postMessage helpers for the same-origin iframe apps under public/.
 * Messages we own use the `{ ns: 'nightos', type, payload }` envelope. The vendor
 * bundles are compiled and keep their legacy flat shapes ({ action | type, ...fields }),
 * so those still pass through unchanged in both directions.
 */
export const FRAME_NS = 'nightos';

export interface FrameEnvelope<T = unknown> {
  ns: typeof FRAME_NS;
  type: string;
  payload: T;
}

/** Vendor bundles post loosely shaped objects; handlers narrow the fields they read. */
export type FrameMessage = Record<string, any>;

function isEnvelope(data: FrameMessage): data is FrameEnvelope {
  return data.ns === FRAME_NS && typeof data.type === 'string';
}

/** Flattens an envelope to the legacy `{ type, ...payload }` shape so one handler serves both. */
function normalize(data: FrameMessage): FrameMessage {
  if (!isEnvelope(data)) return data;
  const payload = data.payload && typeof data.payload === 'object' ? data.payload : {};
  return { ...payload, type: data.type };
}

export function postToFrame(iframe: HTMLIFrameElement | null, message: FrameMessage | FrameEnvelope): void {
  iframe?.contentWindow?.postMessage(message, window.location.origin);
}

/**
 * Calls `onMessage` for object messages posted by this iframe's window on our own origin,
 * and only while `active`. Messages from any other window or origin are ignored.
 */
export function useFrameMessages(
  iframeRef: RefObject<HTMLIFrameElement | null>,
  active: boolean,
  onMessage: (message: FrameMessage) => void
) {
  useEffect(() => {
    if (!active) return;

    const handler = (e: MessageEvent) => {
      const frameWindow = iframeRef.current?.contentWindow;
      if (!frameWindow || e.source !== frameWindow || e.origin !== window.location.origin) return;
      if (!e.data || typeof e.data !== 'object') return;
      onMessage(normalize(e.data));
    };

    window.addEventListener('message', handler);
    return () => window.removeEventListener('message', handler);
  }, [iframeRef, active, onMessage]);
}

// Duck-typed because elements inside the iframe come from another realm (instanceof fails).
function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return el?.tagName === 'INPUT' || el?.tagName === 'TEXTAREA' || el?.isContentEditable === true;
}

/**
 * Keys pressed inside a focused iframe never reach our window, so the component's
 * close keys (and the Use Overlay key) are forwarded from the iframe's own window. Returns the iframe `onLoad`
 * handler; the listener is removed when the page unloads or the component unmounts.
 * Keys typed into a field, or already handled by the page (defaultPrevented), are ignored.
 */
export function useFrameCloseKeys(isCloseKey: (e: KeyboardEvent) => boolean, onClose: () => void) {
  const latest = useRef({ isCloseKey, onClose });
  const detachRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    latest.current = { isCloseKey, onClose };
  });

  useEffect(() => () => detachRef.current?.(), []);

  return useCallback((e: SyntheticEvent<HTMLIFrameElement>) => {
    detachRef.current?.();
    const frameWindow = e.currentTarget.contentWindow;
    if (!frameWindow) return;

    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.defaultPrevented) return;
      // The Use Overlay key must work while an iframe has focus, or the
      // player could not hand the mouse and keyboard back to Roblox.
      if (normalizeKey(ev.key) === normalizeKey(settingsStore.getKey('interactMode'))) {
        ev.preventDefault();
        window.dispatchEvent(new KeyboardEvent('keydown', { key: ev.key }));
        return;
      }
      if (isTypingTarget(ev.target)) return;
      if (!latest.current.isCloseKey(ev)) return;
      ev.preventDefault();
      latest.current.onClose();
    };
    const detach = () => {
      frameWindow.removeEventListener('keydown', onKeyDown);
      frameWindow.removeEventListener('pagehide', detach);
      detachRef.current = null;
    };

    frameWindow.addEventListener('keydown', onKeyDown);
    frameWindow.addEventListener('pagehide', detach);
    detachRef.current = detach;
  }, []);
}
