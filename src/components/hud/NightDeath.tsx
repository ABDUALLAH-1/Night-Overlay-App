import { useCallback, useEffect, useRef } from 'react';
import { useRegisterWidgetRect } from '@/hooks/useRegisterWidgetRect';
import { postToFrame, useFrameMessages, type FrameMessage } from '@/lib/frameBridge';

interface NightDeathProps {
  isOpen: boolean;
  /** The player's Roblox user id (not the citizen id). */
  robloxId?: string;
  avatarUrl?: string | null;
  onEvent: (event: 'callEmergency' | 'faceDeath' | 'timeExpired') => void;
}

/**
 * NightDeath — Authentic Full-Screen Death & Incapacitation Overlay for Night Town RP.
 * Directly mounts the native web application in /deathscreen/index.html.
 * Features:
 * 1. Dramatic "YOU ARE UNCONSCIOUS" Typography & Atmosphere.
 * 2. Real-time 5:00 Minute (300s) Unskippable Countdown Timer.
 * 3. Left-side Avatar Stage with Glitch & Scanline Visuals + Breathing Animation.
 * 4. Realistic Heartbeat Audio Loop (heartbeat.wav).
 * 5. Interactive "CALL EMERGENCY" (911 Dispatch) Button.
 * 6. "FACE DEATH" Button (strictly locked during the 5:00 min timer).
 * 7. Keypress Locking: Blocks Escape and X keys from closing the overlay.
 */
export function NightDeath({ isOpen, robloxId, avatarUrl, onEvent }: NightDeathProps) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  // Register interactive rect so mouse clicks are captured in Tauri overlay
  useRegisterWidgetRect('deathScreen', isOpen, containerRef);

  const playerId = robloxId || '1';
  const resolvedAvatar =
    avatarUrl ||
    `https://www.roblox.com/headshot-thumbnail/image?userId=${encodeURIComponent(playerId)}&width=420&height=420&format=png`;

  // Tell the iframe which player to show. Sent again on load because the
  // mount-time message reaches the blank document before the page loads.
  const showDeathscreen = useCallback(() => {
    postToFrame(iframeRef.current, {
      action: 'showDeathscreen',
      playerId,
      avatarUrl: resolvedAvatar,
    });
  }, [playerId, resolvedAvatar]);

  useEffect(() => {
    if (isOpen) showDeathscreen();
  }, [isOpen, showDeathscreen]);

  // Listen for death events from the iframe
  const handleMessage = useCallback(
    (data: FrameMessage) => {
      if (data.source === 'deathscreen') {
        const event = data.event as 'callEmergency' | 'faceDeath' | 'timeExpired';
        if (event === 'callEmergency') {
          onEvent('callEmergency');
        } else if (event === 'faceDeath' || event === 'timeExpired') {
          onEvent(event);
        }
      }
    },
    [onEvent]
  );

  useFrameMessages(iframeRef, isOpen, handleMessage);

  // Block any keyboard closing attempt (ESC or X) while incapacitated
  useEffect(() => {
    if (!isOpen) return;

    const blockKeys = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key.toLowerCase() === 'x') {
        e.stopPropagation();
        e.preventDefault();
      }
    };

    window.addEventListener('keydown', blockKeys, { capture: true });
    return () => window.removeEventListener('keydown', blockKeys, { capture: true });
  }, [isOpen]);

  if (!isOpen) return null;

  return (
    <div
      ref={containerRef}
      className="fixed inset-0 z-[9995] pointer-events-auto select-none bg-black/85 w-screen h-screen overflow-hidden"
      style={{ width: '100vw', height: '100vh' }}
    >
      <iframe
        ref={iframeRef}
        // The page opens itself on load, so the avatar has to be in the address too.
        src={`./deathscreen/index.html?player=${encodeURIComponent(playerId)}&avatar=${encodeURIComponent(resolvedAvatar)}`}
        className="w-full h-full border-none select-none bg-transparent"
        title="NightDeath • NightOS"
        allow="autoplay"
        style={{ background: 'transparent', backgroundColor: 'transparent' }}
        onLoad={showDeathscreen}
      />
    </div>
  );
}
