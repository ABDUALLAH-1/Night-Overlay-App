import { motion, AnimatePresence } from 'framer-motion';
import type { ZoneType } from '@/types';

export type { ZoneType };

interface ZoneOverlayProps {
  currentZone: ZoneType;
}

/**
 * ZoneOverlay Component
 * Top-center real-time safe/danger area indicator with subtle header ambient glow.
 */
export function ZoneOverlay({ currentZone }: ZoneOverlayProps) {
  if (!currentZone) return null;

  const zoneConfigs = {
    safe: {
      title: 'SAFE AREA',
      icon: '/zones/icon-zone-green.png',
      headerGlow: 'radial-gradient(ellipse at 50% 0%, rgba(34, 197, 94, 0.18) 0%, rgba(34, 197, 94, 0.08) 45%, transparent 75%)',
      iconGlow: 'drop-shadow(0 0 6px rgba(74, 222, 128, 0.6)) drop-shadow(0 2px 4px rgba(0, 0, 0, 0.5))',
      textShadow: '0 2px 8px rgba(0, 0, 0, 0.8), 0 0 10px rgba(74, 222, 128, 0.4)',
    },
    red: {
      title: 'DANGER AREA',
      icon: '/zones/icon-zone-red.png',
      headerGlow: 'radial-gradient(ellipse at 50% 0%, rgba(239, 68, 68, 0.20) 0%, rgba(239, 68, 68, 0.08) 45%, transparent 75%)',
      iconGlow: 'drop-shadow(0 0 6px rgba(248, 113, 113, 0.6)) drop-shadow(0 2px 4px rgba(0, 0, 0, 0.5))',
      textShadow: '0 2px 8px rgba(0, 0, 0, 0.8), 0 0 10px rgba(239, 68, 68, 0.4)',
    },
    neutral: {
      title: 'NEUTRAL AREA',
      icon: '/zones/icon-zone-neutral.png',
      headerGlow: 'radial-gradient(ellipse at 50% 0%, rgba(249, 115, 22, 0.18) 0%, rgba(249, 115, 22, 0.06) 45%, transparent 75%)',
      iconGlow: 'drop-shadow(0 0 6px rgba(251, 146, 60, 0.6)) drop-shadow(0 2px 4px rgba(0, 0, 0, 0.5))',
      textShadow: '0 2px 8px rgba(0, 0, 0, 0.8), 0 0 10px rgba(249, 115, 22, 0.4)',
    },
    danger: {
      title: 'DANGER AREA',
      icon: '/zones/icon-zone-danger.png',
      headerGlow: 'radial-gradient(ellipse at 50% 0%, rgba(239, 68, 68, 0.20) 0%, rgba(239, 68, 68, 0.08) 45%, transparent 75%)',
      iconGlow: 'drop-shadow(0 0 6px rgba(248, 113, 113, 0.6)) drop-shadow(0 2px 4px rgba(0, 0, 0, 0.5))',
      textShadow: '0 2px 8px rgba(0, 0, 0, 0.8), 0 0 10px rgba(239, 68, 68, 0.4)',
    },
    police: {
      title: 'POLICE DEPARTMENT',
      icon: '/zones/icon-zone-neutral.png',
      headerGlow: 'radial-gradient(ellipse at 50% 0%, rgba(59, 130, 246, 0.20) 0%, rgba(59, 130, 246, 0.08) 45%, transparent 75%)',
      iconGlow: 'drop-shadow(0 0 6px rgba(96, 165, 250, 0.6)) drop-shadow(0 2px 4px rgba(0, 0, 0, 0.5))',
      textShadow: '0 2px 8px rgba(0, 0, 0, 0.8), 0 0 10px rgba(59, 130, 246, 0.4)',
    },
    hospital: {
      title: 'MEDICAL CENTER',
      icon: '/zones/icon-zone-green.png',
      headerGlow: 'radial-gradient(ellipse at 50% 0%, rgba(6, 182, 212, 0.20) 0%, rgba(6, 182, 212, 0.08) 45%, transparent 75%)',
      iconGlow: 'drop-shadow(0 0 6px rgba(34, 211, 238, 0.6)) drop-shadow(0 2px 4px rgba(0, 0, 0, 0.5))',
      textShadow: '0 2px 8px rgba(0, 0, 0, 0.8), 0 0 10px rgba(6, 182, 212, 0.4)',
    },
    custom: {
      title: 'RESTRICTED AREA',
      icon: '/zones/icon-zone-neutral.png',
      headerGlow: 'radial-gradient(ellipse at 50% 0%, rgba(234, 179, 8, 0.20) 0%, rgba(234, 179, 8, 0.08) 45%, transparent 75%)',
      iconGlow: 'drop-shadow(0 0 6px rgba(250, 204, 21, 0.6)) drop-shadow(0 2px 4px rgba(0, 0, 0, 0.5))',
      textShadow: '0 2px 8px rgba(0, 0, 0, 0.8), 0 0 10px rgba(234, 179, 8, 0.4)',
    },
  };

  const config = (zoneConfigs as Record<string, any>)[currentZone];
  if (!config) return null;

  return (
    <AnimatePresence mode="wait">
      <div key={currentZone} className="pointer-events-none fixed inset-0 z-40 select-none overflow-hidden">
        {/* Subtle, soft top header gradient only */}
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.4 }}
          className="absolute top-0 left-0 right-0 h-44 pointer-events-none"
          style={{ background: config.headerGlow }}
        />

        {/* HUD Center: Title & Icon */}
        <motion.div
          initial={{ opacity: 0, y: -15, scale: 0.95 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -15, scale: 0.95 }}
          transition={{ type: 'spring', damping: 22, stiffness: 300 }}
          className="absolute top-6 left-1/2 -translate-x-1/2 flex flex-col items-center gap-1.5 pointer-events-none"
        >
          {/* Zone Title */}
          <span
            className="text-white text-base font-bold tracking-[0.14em] uppercase"
            style={{
              fontFamily: "'Inter', 'Segoe UI', system-ui, -apple-system, sans-serif",
              textShadow: config.textShadow,
            }}
          >
            {config.title}
          </span>

          {/* Center Zone Icon */}
          <motion.img
            initial={{ scale: 0.95 }}
            animate={{ scale: [0.97, 1.03, 0.97] }}
            transition={{ repeat: Infinity, duration: 3, ease: 'easeInOut' }}
            src={config.icon}
            alt={config.title}
            className="w-11 h-11 object-contain"
            style={{
              filter: config.iconGlow,
            }}
          />
        </motion.div>
      </div>
    </AnimatePresence>
  );
}
