import { useRef } from 'react';
import { motion } from 'framer-motion';
import { Mic, Radio, Navigation } from 'lucide-react';
import { useRegisterWidgetRect } from '@/hooks/useRegisterWidgetRect';
import { useCoordinates } from '@/lib/coordinateEngine';
import type { CharacterData } from '@/types';
import type { VoiceRange } from '@/voice/types';

interface NightHUDProps {
  character?: CharacterData;
  onOpenBadge?: () => void;
  onOpenMap?: () => void;
  isTalking?: boolean;
  isRadioActive?: boolean;
  voiceRange?: VoiceRange;
  onCycleVoiceRange?: () => void;
}

/**
 * NightHUD Component
 * Top-right persistent voice & tactical location HUD.
 */
export function NightHUD({
  isTalking = false,
  isRadioActive = false,
  voiceRange = 15,
  onCycleVoiceRange,
}: NightHUDProps) {
  const hudRef = useRef<HTMLDivElement>(null);
  useRegisterWidgetRect('hud', true, hudRef);

  const { postalCode, streetName } = useCoordinates();

  return (
    <motion.div
      initial={{ opacity: 0, y: -20 }}
      animate={{ opacity: 1, y: 0 }}
      className="absolute top-4 right-4 z-50 flex flex-col items-end gap-1.5 pointer-events-none select-none"
    >
      {/* Live Voice Indicator (Clean Minimal Pill) */}
      <div
        ref={hudRef}
        className="flex items-center gap-2 pointer-events-auto cursor-default"
        data-interactive="true"
      >
        <div
          onClick={onCycleVoiceRange}
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl border backdrop-blur-md shadow-lg transition cursor-pointer active:scale-95 ${
            isRadioActive
              ? 'bg-amber-500/20 border-amber-500 text-amber-400 shadow-[0_0_12px_rgba(245,158,11,0.5)]'
              : isTalking
                ? 'bg-emerald-500/20 border-emerald-500 text-emerald-400 shadow-[0_0_12px_rgba(16,185,129,0.5)]'
                : 'bg-black/50 border-white/10 text-white/80 hover:text-white hover:border-white/30'
          }`}
          title="Voice Status: Click or press [H] to cycle range (5m/15m/35m). Hold [V] to Talk, [G] for Radio."
        >
          {isRadioActive ? (
            <Radio size={13} className="animate-pulse text-amber-400" />
          ) : (
            <Mic
              size={13}
              className={isTalking ? 'animate-pulse text-emerald-400' : 'text-white/80'}
            />
          )}

          <div className="flex items-center gap-1.5">
            <span className="text-[11px] font-mono font-bold tracking-tight">
              {isRadioActive ? 'RADIO' : `${voiceRange}m`}
            </span>
            {!isRadioActive && (
              <div className="flex items-center gap-0.5 ml-0.5">
                <span className={`w-1 h-1 rounded-full ${voiceRange >= 5 ? 'bg-current' : 'bg-white/20'}`} />
                <span className={`w-1 h-1 rounded-full ${voiceRange >= 15 ? 'bg-current' : 'bg-white/20'}`} />
                <span className={`w-1 h-1 rounded-full ${voiceRange >= 35 ? 'bg-current' : 'bg-white/20'}`} />
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Tactical Location Pill (ER:LC Postal Code & Street Name) */}
      {postalCode && (
        <motion.div
          initial={{ opacity: 0, y: -4 }}
          animate={{ opacity: 1, y: 0 }}
          className="flex items-center gap-2 px-2.5 py-1 rounded-lg backdrop-blur-md shadow-lg border border-border/80 pointer-events-auto bg-card/90 text-xs font-mono select-none"
          title={`Active ER:LC Location: ${streetName || 'Liberty County'} • Postal Code: ${postalCode}`}
        >
          <div className="flex items-center gap-1.5 text-primary">
            <Navigation size={11} className="rotate-45" />
            <span className="font-extrabold tracking-wider bg-primary/15 px-1.5 py-0.5 rounded text-[10px] text-primary border border-primary/25">
              POSTAL {postalCode}
            </span>
          </div>
          <span className="text-foreground/90 font-sans font-semibold text-[11px] truncate max-w-[190px]">
            {streetName || 'Liberty County'}
          </span>
        </motion.div>
      )}
    </motion.div>
  );
}
