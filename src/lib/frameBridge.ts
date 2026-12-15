import { useEffect, type RefObject } from 'react';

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
