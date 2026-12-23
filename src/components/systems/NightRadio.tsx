import { useState, useEffect, useRef, useCallback } from 'react';
import { motion } from 'framer-motion';
import { useRegisterWidgetRect } from '@/hooks/useRegisterWidgetRect';
import { postToFrame, useFrameCloseKeys, useFrameMessages, type FrameMessage } from '@/lib/frameBridge';
import { isPanelKeybind } from '@/lib/settingsStore';

interface NightRadioProps {
  isOpen: boolean;
  onClose: () => void;
  /** Global radio PTT state (uiohook) forwarded to the radio iframe. */
  pttActive?: boolean;
}

const isRadioCloseKey = (e: KeyboardEvent) => e.key.toLowerCase() === 'x' || isPanelKeybind(e);
// The overlay's key handler toggles a panel on its own key, but it cannot
// see keys pressed inside the iframe, so there the panel key closes too.
const isRadioFrameCloseKey = (e: KeyboardEvent) => isRadioCloseKey(e) || isPanelKeybind(e, 'radio');

/**
 * NightRadio — Tactical Radio Transceiver for Night Town RP.
 * Standalone draggable walkie-talkie.
 * Closed via its own keybind, the close key or X.
 */
export function NightRadio({ isOpen, onClose, pttActive = false }: NightRadioProps) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const dragLayerRef = useRef<HTMLDivElement>(null);
  const dragState = useRef<{ startX: number; startY: number; posX: number; posY: number } | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const [position, setPosition] = useState(() => ({
    x: Math.max(20, (typeof window !== 'undefined' ? window.innerWidth : 1920) - 430),
    y: Math.max(20, (typeof window !== 'undefined' ? window.innerHeight : 1080) / 2 - 270),
  }));

  useRegisterWidgetRect('radio', isOpen, containerRef, `${position.x}-${position.y}`);
  // The radio rect only moves on mouse-up, so a fast drag would leave it and fall
  // through to the game; a full-viewport layer keeps the mouse (and the iframe
  // from swallowing mousemove/mouseup) until the drag ends.
  useRegisterWidgetRect('radio-drag', isOpen && isDragging, dragLayerRef);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const activeTag = document.activeElement?.tagName;
      const isInputActive =
        activeTag === 'INPUT' ||
        activeTag === 'TEXTAREA' ||
        (document.activeElement as HTMLElement)?.isContentEditable;
      if (isInputActive) return;

      if (isRadioCloseKey(e) && isOpen) {
        onClose();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [isOpen, onClose]);

  const attachFrameCloseKeys = useFrameCloseKeys(isRadioFrameCloseKey, onClose);

  // The radio's own close button only hides the page inside the iframe.
  const handleFrameMessage = useCallback(
    (data: FrameMessage) => {
      if (data.action === 'radio:close') onClose();
    },
    [onClose]
  );
  useFrameMessages(iframeRef, isOpen, handleFrameMessage);

  // Show the page again on reopen; on close, hand keyboard focus back.
  useEffect(() => {
    if (isOpen) postToFrame(iframeRef.current, { type: 'radio:show' });
    else if (document.activeElement === iframeRef.current) iframeRef.current?.blur();
  }, [isOpen]);

  // Forward the global PTT state into the iframe, open or hidden. `onLoad` replays
  // the current state because the iframe may finish loading after the key was pressed.
  useEffect(() => {
    postToFrame(iframeRef.current, { type: 'radio:ptt', active: pttActive });
  }, [pttActive]);

  const handleMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    dragState.current = {
      startX: e.clientX,
      startY: e.clientY,
      posX: position.x,
      posY: position.y,
    };
    setIsDragging(true);

    const handleMouseMove = (ev: MouseEvent) => {
      if (!dragState.current || !containerRef.current) return;
      const dx = ev.clientX - dragState.current.startX;
      const dy = ev.clientY - dragState.current.startY;
      const newX = Math.max(0, Math.min(window.innerWidth - 100, dragState.current.posX + dx));
      const newY = Math.max(0, Math.min(window.innerHeight - 100, dragState.current.posY + dy));
      containerRef.current.style.left = `${newX}px`;
      containerRef.current.style.top = `${newY}px`;
    };

    const handleMouseUp = (ev: MouseEvent) => {
      if (dragState.current) {
        const dx = ev.clientX - dragState.current.startX;
        const dy = ev.clientY - dragState.current.startY;
        setPosition({
          x: Math.max(0, Math.min(window.innerWidth - 100, dragState.current.posX + dx)),
          y: Math.max(0, Math.min(window.innerHeight - 100, dragState.current.posY + dy)),
        });
      }
      dragState.current = null;
      setIsDragging(false);
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
  };

  return (
    <>
      {isOpen && isDragging && (
        <div ref={dragLayerRef} className="fixed inset-0 z-[6501] pointer-events-auto cursor-grabbing" />
      )}
      {/* Always mounted: hiding keeps the voice connection, unmounting drops it. */}
      <motion.div
        ref={containerRef}
        initial={{ opacity: 0, scale: 0.9 }}
        animate={
          isOpen
            ? { opacity: 1, scale: 1, visibility: 'visible' }
            : { opacity: 0, scale: 0.9, transitionEnd: { visibility: 'hidden' } }
        }
        transition={{ type: 'spring', damping: 24, stiffness: 300 }}
        className={`fixed z-[6500] select-none ${isOpen ? 'pointer-events-auto' : 'pointer-events-none'}`}
        style={{
          left: `${position.x}px`,
          top: `${position.y}px`,
          width: '360px',
          height: '480px',
          background: 'transparent',
          backgroundColor: 'transparent',
        }}
      >
            {/* Drag handle (top of the radio) */}
            <div
              onMouseDown={handleMouseDown}
              className="absolute top-0 left-0 right-0 h-12 cursor-grab active:cursor-grabbing z-10"
              style={{ background: 'transparent' }}
              title="Drag NightRadio"
            />

            {/* Radio iframe — transparent background, content provides its own frame */}
            <iframe
              ref={iframeRef}
              src="./radio/index.html"
              className="w-full h-full border-none"
              title="NightRadio • NightOS"
              style={{ background: 'transparent', backgroundColor: 'transparent' }}
              onLoad={(e) => {
                attachFrameCloseKeys(e);
                postToFrame(iframeRef.current, { type: 'radio:ptt', active: pttActive });
              }}
            />
      </motion.div>
    </>
  );
}
