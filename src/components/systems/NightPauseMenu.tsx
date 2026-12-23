import { useState, useEffect, useRef, useCallback } from 'react';
import { motion, AnimatePresence, useMotionValue, useSpring, useTransform } from 'framer-motion';
import {
  Store,
  Home,
  Settings,
  MapPin,
  Briefcase,
} from 'lucide-react';
import { useRegisterWidgetRect } from '@/hooks/useRegisterWidgetRect';
import { useGameStore } from '@/lib/gameStore';
import { sound } from '@/lib/soundManager';
import { toast } from 'sonner';
import type { CharacterData } from '@/types';

export interface NightPauseMenuProps {
  isOpen: boolean;
  onClose: () => void;
  character?: CharacterData | null;
  onOpenSettings?: () => void;
  onOpenMap?: () => void;
  onOpenHUD?: () => void;
  onQuitGame?: () => void;
  /** Shown only for staff (the module passes it when the keys allow). */
  onOpenDashboard?: () => void;
  dashboardLabel?: string;
  /** Shown only for a department or gang boss. */
  onOpenTeam?: () => void;
  teamLabel?: string;
}

type NavigableAction = 'hud' | 'map' | 'store_robbery' | 'house_robbery' | 'settings' | 'quit';

export function NightPauseMenu({
  isOpen,
  onClose,
  character,
  onOpenSettings,
  onOpenMap,
  onOpenHUD,
  onQuitGame,
  onOpenDashboard,
  dashboardLabel,
  onOpenTeam,
  teamLabel,
}: NightPauseMenuProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const { activeCharacter } = useGameStore();

  // Register interactive hit-test box for Tauri click-through engine
  useRegisterWidgetRect('night-pause-menu', isOpen, containerRef);

  // Time state (updates dynamically)
  const [timeState, setTimeState] = useState({
    time: '16:37',
    date: 'SUN, NOV 08',
  });

  // The clock only ticks while the menu is visible.
  useEffect(() => {
    if (!isOpen) return;
    const updateTime = () => {
      const now = new Date();
      const hours = String(now.getHours()).padStart(2, '0');
      const minutes = String(now.getMinutes()).padStart(2, '0');
      const day = now.toLocaleDateString('en-US', { weekday: 'short' }).toUpperCase();
      const month = now.toLocaleDateString('en-US', { month: 'short' }).toUpperCase();
      const dayNum = String(now.getDate()).padStart(2, '0');

      setTimeState({
        time: `${hours}:${minutes}`,
        date: `${day}, ${month} ${dayNum}`,
      });
    };

    updateTime();
    const interval = setInterval(updateTime, 1000);
    return () => clearInterval(interval);
  }, [isOpen]);

  // 3D Spatial Mouse Parallax Motion Values
  const mouseX = useMotionValue(0);
  const mouseY = useMotionValue(0);

  const springConfig = { damping: 28, stiffness: 220, mass: 0.8 };
  const smoothX = useSpring(mouseX, springConfig);
  const smoothY = useSpring(mouseY, springConfig);

  // Exact Diegetic In-Game Perspective Tilt
  const dynamicRotateY = useTransform(smoothX, [-0.5, 0.5], [-14, -8]);
  const dynamicRotateX = useTransform(smoothY, [-0.5, 0.5], [2.5, -1]);

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const xPct = (e.clientX - rect.left) / rect.width - 0.5;
    const yPct = (e.clientY - rect.top) / rect.height - 0.5;
    mouseX.set(xPct);
    mouseY.set(yPct);
  };

  const handleMouseLeave = () => {
    mouseX.set(0);
    mouseY.set(0);
  };

  // Keyboard navigation between interactive buttons
  const [focusedAction, setFocusedAction] = useState<NavigableAction>('settings');

  // Resolved Character Data (matching reference screenshot bottom-left)
  const char = character || activeCharacter;
  const charName = char?.name && char.name !== 'No Character' ? char.name : 'JABER DEV';
  const jobLabel =
    typeof char?.job === 'object' && char?.job !== null
      ? char.job.label || char.job.name
      : typeof char?.job === 'string'
        ? char.job
        : 'Premium Deluxe - Manager';
  const citizenId = char?.citizenId || 'TW731689';
  const bankAmount = char?.bank !== undefined ? char.bank.toLocaleString() : '99,999,999,999,510,000';
  const cashAmount = char?.cash !== undefined ? char.cash.toLocaleString() : '42,732';

  // Server Live Status
  const onlineCount = 1;
  const maxPlayers = 48;
  const serverCirclePct = (onlineCount / maxPlayers) * 100;

  // Execute selected action
  const executeAction = useCallback((action: NavigableAction) => {
    sound.click();
    switch (action) {
      case 'hud':
        if (onOpenHUD) onOpenHUD();
        else toast.info('HUD System', { description: 'HUD configuration toggled.' });
        break;
      case 'map':
        if (onOpenMap) onOpenMap();
        else toast.info('World Map', { description: 'Opening GPS navigation map...' });
        break;
      case 'store_robbery':
        toast.success('Store Robbery', { description: 'Activity is currently AVAILABLE! Plan your approach.' });
        break;
      case 'house_robbery':
        toast.warning('House Robbery', { description: 'Activity on cooldown or waiting for police availability.' });
        break;
      case 'settings':
        if (onOpenSettings) onOpenSettings();
        else toast.info('Settings', { description: 'Opening system settings...' });
        break;
      case 'quit':
        if (onQuitGame) {
          onQuitGame();
        } else {
          toast.error('Quit Game', { description: 'Disconnecting from city session...' });
        }
        break;
    }
  }, [onOpenHUD, onOpenMap, onOpenSettings, onQuitGame]);

  // Global Keyboard Listener for Pause Menu
  // Claim keyboard focus when the menu opens
  useEffect(() => {
    if (isOpen) containerRef.current?.focus();
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        sound.click();
        onClose();
        return;
      }

      if (e.key === 'Enter') {
        e.preventDefault();
        executeAction(focusedAction);
        return;
      }

      // 2D Spatial Arrow Key Navigation between 3 columns
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        sound.click();
        if (focusedAction === 'hud') setFocusedAction('map');
        else if (focusedAction === 'store_robbery' || focusedAction === 'house_robbery') setFocusedAction('settings');
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        sound.click();
        if (focusedAction === 'map') setFocusedAction('hud');
        else if (focusedAction === 'settings') setFocusedAction('store_robbery');
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        sound.click();
        if (focusedAction === 'hud' || focusedAction === 'map') setFocusedAction('settings');
        else if (focusedAction === 'store_robbery') setFocusedAction('house_robbery');
        else if (focusedAction === 'house_robbery' || focusedAction === 'settings') setFocusedAction('quit');
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        sound.click();
        if (focusedAction === 'quit') setFocusedAction('settings');
        else if (focusedAction === 'house_robbery') setFocusedAction('store_robbery');
        else if (focusedAction === 'store_robbery' || focusedAction === 'settings') setFocusedAction('map');
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, focusedAction, executeAction, onClose]);

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-[9990] pointer-events-auto select-none overflow-hidden font-sans">
          {/* Subtle Ambient Vignette / Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="absolute inset-0 bg-black/45 backdrop-blur-[2px] pointer-events-auto"
            onClick={onClose}
          />

          {/* Top-Right Location Badge */}
          <motion.div
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            transition={{ duration: 0.25 }}
            className="absolute top-7 right-10 flex items-center gap-1.5 text-xs font-semibold tracking-wider text-white/90 drop-shadow-md z-10"
          >
            <MapPin className="size-3.5 text-white/90 fill-white/20" />
            <span className="font-sans text-white/95">Mission Row - Atlee St</span>
          </motion.div>

          {/* Bottom-Left Character Identity Card (Exact reference replica) */}
          <motion.div
            initial={{ opacity: 0, x: -30 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -30 }}
            transition={{ duration: 0.3, ease: 'easeOut' }}
            className="absolute bottom-8 left-8 z-10 flex flex-col gap-1 pointer-events-auto select-none"
          >
            <h1 className="text-2xl font-black tracking-wider text-white uppercase drop-shadow-lg font-sans">
              {charName}
            </h1>
            <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-300">
              <Briefcase className="size-3.5 text-orange-500" />
              <span>{jobLabel}</span>
            </div>
            <div className="flex items-center gap-2 text-xs font-mono text-zinc-400">
              <span className="text-red-400">🪪</span>
              <span>{citizenId}</span>
              <span className="text-orange-500 font-bold"># 1</span>
            </div>
            <div className="flex items-center gap-3.5 mt-0.5 text-xs font-mono font-bold">
              <div className="flex items-center gap-1 text-white">
                <span className="text-orange-500 font-extrabold">$$</span>
                <span>{bankAmount}</span>
              </div>
              <div className="flex items-center gap-1 text-white">
                <span className="text-orange-400">🏦</span>
                <span>${cashAmount}</span>
              </div>
            </div>
          </motion.div>

          {/* 3D Spatial Pause Menu (Unified Bento Glass Slab) */}
          <div
            className="absolute inset-0 flex items-center justify-end pr-10 lg:pr-14 pointer-events-none"
            style={{ perspective: '1400px' }}
          >
            <motion.div
              ref={containerRef}
              tabIndex={0}
              onMouseMove={handleMouseMove}
              onMouseLeave={handleMouseLeave}
              initial={{ opacity: 0, x: 100, scale: 0.96 }}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              exit={{ opacity: 0, x: 100, scale: 0.96 }}
              transition={{ type: 'spring', damping: 26, stiffness: 220 }}
              style={{
                rotateY: dynamicRotateY,
                rotateX: dynamicRotateX,
                transformOrigin: 'right center',
                transformStyle: 'preserve-3d',
              }}
              className="pointer-events-auto relative flex flex-col select-none focus:outline-none"
            >
              {/* Top Header Label: PAUSE MENU (above Column 1) */}
              <div className="mb-2 pl-1">
                <span className="text-xs font-black italic tracking-[0.25em] text-white uppercase font-sans drop-shadow">
                  PAUSE MENU
                </span>
              </div>

              {/* ─── The Unified Glass Slab Panel (Single Shell, 3 Internal Compartments) ─── */}
              <div className="w-[660px] h-[395px] rounded-xl bg-[#0a0d14]/85 border border-white/[0.12] backdrop-blur-xl shadow-[inset_0_1px_0_0_rgba(255,255,255,0.12),0_30px_70px_-15px_rgba(0,0,0,0.95)] overflow-hidden flex divide-x divide-white/[0.08]">
                {/* ─── Column 1: SERVER ─── */}
                <div className="w-[210px] h-full p-4 flex flex-col justify-between">
                  {/* Top: Header, Meter, Police/EMS */}
                  <div>
                    <h2 className="text-sm font-black tracking-[0.18em] text-white uppercase font-sans">
                      SERVER
                    </h2>
                    <p className="text-[10px] font-bold tracking-[0.2em] text-zinc-400 uppercase font-sans mt-0.5">
                      LIVE STATUS
                    </p>

                    {/* Circular Live Status Meter */}
                    <div className="relative my-4 flex items-center justify-center">
                      <svg className="size-28 -rotate-90" viewBox="0 0 100 100">
                        {/* Background track */}
                        <circle
                          cx="50"
                          cy="50"
                          r="42"
                          className="stroke-white/10 fill-none"
                          strokeWidth="2.5"
                        />
                        {/* Active Progress */}
                        <circle
                          cx="50"
                          cy="50"
                          r="42"
                          className="stroke-white/40 fill-none transition-all duration-700"
                          strokeWidth="2.5"
                          strokeDasharray={264}
                          strokeDashoffset={264 - (264 * serverCirclePct) / 100}
                          strokeLinecap="round"
                        />
                        {/* Top Indicator Tick (Orange Pill) */}
                        <line
                          x1="50"
                          y1="5"
                          x2="50"
                          y2="12"
                          className="stroke-orange-500"
                          strokeWidth="3.5"
                          strokeLinecap="round"
                        />
                      </svg>
                      {/* Center Stats */}
                      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                        <div className="flex items-baseline font-mono text-xl font-bold text-white tracking-tight">
                          <span>{onlineCount}</span>
                          <span className="text-xs text-zinc-400 font-normal">/{maxPlayers}</span>
                        </div>
                        <span className="text-[9px] font-bold tracking-widest text-zinc-400 uppercase font-mono mt-0.5">
                          ONLINE
                        </span>
                      </div>
                    </div>

                    {/* Duty Police / EMS Count */}
                    <div className="border-t border-white/[0.08] pt-3 space-y-1.5 text-[11px] font-mono">
                      <div className="flex items-center justify-between">
                        <span className="text-zinc-400 font-medium tracking-wide">POLICE</span>
                        <span className="text-zinc-500 font-semibold">NONE</span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-zinc-400 font-medium tracking-wide">EMS</span>
                        <span className="text-zinc-500 font-semibold">NONE</span>
                      </div>
                    </div>
                  </div>

                  {/* Bottom: Stacked Minimalist Buttons (HUD & WORLD MAP) */}
                  <div className="flex flex-col gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => executeAction('hud')}
                      onMouseEnter={() => setFocusedAction('hud')}
                      className={`w-full h-9 rounded-md text-[11px] font-black tracking-[0.2em] uppercase transition-all duration-150 border text-center ${
                        focusedAction === 'hud'
                          ? 'bg-white/20 border-white text-white shadow-[0_0_15px_rgba(255,255,255,0.25)] ring-1 ring-white/50'
                          : 'bg-black/40 border-white/10 text-zinc-300 hover:border-white/30 hover:bg-white/10 hover:text-white'
                      }`}
                    >
                      HUD
                    </button>
                    <button
                      type="button"
                      onClick={() => executeAction('map')}
                      onMouseEnter={() => setFocusedAction('map')}
                      className={`w-full h-9 rounded-md text-[11px] font-black tracking-[0.2em] uppercase transition-all duration-150 border text-center ${
                        focusedAction === 'map'
                          ? 'bg-white/20 border-white text-white shadow-[0_0_15px_rgba(255,255,255,0.25)] ring-1 ring-white/50'
                          : 'bg-black/40 border-white/10 text-zinc-300 hover:border-white/30 hover:bg-white/10 hover:text-white'
                      }`}
                    >
                      WORLD MAP
                    </button>
                    {onOpenTeam && (
                      <button
                        type="button"
                        onClick={onOpenTeam}
                        className="w-full h-9 rounded-md text-[11px] font-black tracking-[0.2em] uppercase transition-all duration-150 border text-center bg-sky-500/10 border-sky-400/30 text-sky-200 hover:border-sky-300/60 hover:bg-sky-500/20 hover:text-white"
                      >
                        {teamLabel}
                      </button>
                    )}
                    {onOpenDashboard && (
                      <button
                        type="button"
                        onClick={onOpenDashboard}
                        className="w-full h-9 rounded-md text-[11px] font-black tracking-[0.2em] uppercase transition-all duration-150 border text-center bg-amber-500/10 border-amber-400/30 text-amber-200 hover:border-amber-300/60 hover:bg-amber-500/20 hover:text-white"
                      >
                        {dashboardLabel}
                      </button>
                    )}
                  </div>
                </div>

                {/* ─── Column 2: ACTIVITIES ─── */}
                <div className="w-[230px] h-full p-4 flex flex-col justify-between">
                  {/* Top: Header & 2 Activities Slots */}
                  <div>
                    <h2 className="text-sm font-black tracking-[0.18em] text-white uppercase font-sans">
                      ACTIVITIES
                    </h2>
                    <p className="text-[10px] font-bold tracking-[0.2em] text-zinc-400 uppercase font-sans mt-0.5">
                      AVAILABLE ACTIVITIES
                    </p>

                    {/* 2 Activities Square Boxes */}
                    <div className="grid grid-cols-2 gap-3 mt-4">
                      {/* Store Robbery (Active Green Arrow) */}
                      <div className="flex flex-col items-center">
                        <span className="text-emerald-400 text-[10px] mb-1 leading-none font-bold animate-pulse">
                          ▲
                        </span>
                        <button
                          type="button"
                          onClick={() => executeAction('store_robbery')}
                          onMouseEnter={() => setFocusedAction('store_robbery')}
                          className={`w-full aspect-square rounded-xl flex items-center justify-center border transition-all ${
                            focusedAction === 'store_robbery'
                              ? 'bg-emerald-950/50 border-emerald-400 shadow-[0_0_20px_rgba(52,211,153,0.4)] ring-1 ring-emerald-400/50'
                              : 'bg-emerald-950/25 border-emerald-500/40 hover:border-emerald-400/80 shadow-[0_0_12px_rgba(16,185,129,0.15)]'
                          }`}
                        >
                          <Store className="size-6 text-white" />
                        </button>
                        <span className="text-[9.5px] font-black tracking-wider text-emerald-400 uppercase text-center mt-2 font-mono drop-shadow-[0_0_8px_rgba(52,211,153,0.5)]">
                          STORE ROBBERY
                        </span>
                      </div>

                      {/* House Robbery (Inactive Gray) */}
                      <div className="flex flex-col items-center pt-3.5">
                        <button
                          type="button"
                          onClick={() => executeAction('house_robbery')}
                          onMouseEnter={() => setFocusedAction('house_robbery')}
                          className={`w-full aspect-square rounded-xl flex items-center justify-center border transition-all ${
                            focusedAction === 'house_robbery'
                              ? 'bg-white/15 border-white text-white shadow-[0_0_15px_rgba(255,255,255,0.25)]'
                              : 'bg-black/35 border-white/[0.08] text-zinc-500 hover:border-white/20'
                          }`}
                        >
                          <Home className="size-6 text-zinc-500" />
                        </button>
                        <span className="text-[9.5px] font-bold tracking-wider text-zinc-500 uppercase text-center mt-2 font-mono">
                          HOUSE ROBBERY
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Bottom: SETTINGS (Aligned horizontally with WORLD MAP) */}
                  <div className="pt-2">
                    <button
                      type="button"
                      onClick={() => executeAction('settings')}
                      onMouseEnter={() => setFocusedAction('settings')}
                      className={`w-full h-9 rounded-md text-[11px] font-black tracking-[0.2em] uppercase transition-all duration-150 border text-center relative overflow-hidden flex items-center justify-center ${
                        focusedAction === 'settings'
                          ? 'bg-white/20 border-white text-white shadow-[0_0_15px_rgba(255,255,255,0.25)] ring-1 ring-white/50'
                          : 'bg-black/40 border-white/10 text-zinc-300 hover:border-white/30 hover:bg-white/10 hover:text-white'
                      }`}
                    >
                      <span className="relative z-10">SETTINGS</span>
                      {/* Ghost Watermark Cog */}
                      <Settings className="absolute -right-2 top-1/2 -translate-y-1/2 size-10 text-white/[0.06] pointer-events-none rotate-12" />
                    </button>
                  </div>
                </div>

                {/* ─── Column 3: TIME ─── */}
                <div className="w-[220px] h-full p-4 flex flex-col justify-between">
                  {/* Top: Header */}
                  <div>
                    <h2 className="text-sm font-black tracking-[0.18em] text-white uppercase font-sans">
                      TIME
                    </h2>

                    {/* Giant Digital Clock */}
                    <div className="my-10 text-center flex flex-col items-center justify-center">
                      <span className="text-5xl font-black tracking-tight text-white font-sans drop-shadow-md">
                        {timeState.time}
                      </span>
                      <span className="text-xs font-bold tracking-[0.2em] text-zinc-300 uppercase font-sans mt-2">
                        {timeState.date}
                      </span>
                    </div>
                  </div>

                  {/* Bottom: QUIT GAME (Aligned horizontally with WORLD MAP & SETTINGS) */}
                  <div className="pt-2">
                    <button
                      type="button"
                      onClick={() => executeAction('quit')}
                      onMouseEnter={() => setFocusedAction('quit')}
                      className={`w-full h-9 rounded-md text-[11px] font-black tracking-[0.2em] uppercase transition-all duration-150 border text-center ${
                        focusedAction === 'quit'
                          ? 'bg-red-500/25 border-red-500 text-red-100 shadow-[0_0_15px_rgba(239,68,68,0.35)] ring-1 ring-red-400/50'
                          : 'bg-black/40 border-white/10 text-zinc-300 hover:border-red-500/50 hover:text-red-300 hover:bg-red-500/10'
                      }`}
                    >
                      QUIT GAME
                    </button>
                  </div>
                </div>
              </div>

              {/* Bottom Navigation Hints Bar (Matching Screenshot Key Badges) */}
              <div className="mt-3.5 flex items-center justify-end gap-2.5 text-xs font-sans font-bold select-none">
                {/* NAVIGATE */}
                <div className="flex items-center gap-1.5">
                  <span className="flex items-center gap-0.5 rounded bg-white px-1.5 py-0.5 text-[10px] font-black text-black shadow-sm">
                    <span>↑</span>
                    <span>↓</span>
                  </span>
                  <span className="text-white tracking-wider text-[11px] font-bold">NAVIGATE</span>
                </div>

                <span className="text-red-500 font-bold mx-0.5">/</span>

                {/* SELECT */}
                <div className="flex items-center gap-1.5">
                  <span className="rounded bg-white px-2 py-0.5 text-[10px] font-black text-black shadow-sm">
                    ENTER
                  </span>
                  <span className="text-white tracking-wider text-[11px] font-bold">SELECT</span>
                </div>

                <span className="text-red-500 font-bold mx-0.5">/</span>

                {/* RESUME */}
                <div
                  className="flex items-center gap-1.5 cursor-pointer active:scale-95 transition-transform"
                  onClick={onClose}
                >
                  <span className="rounded bg-white px-2 py-0.5 text-[10px] font-black text-black shadow-sm">
                    ESC
                  </span>
                  <span className="text-white tracking-wider text-[11px] font-bold hover:text-zinc-300 transition-colors">
                    RESUME
                  </span>
                </div>
              </div>
            </motion.div>
          </div>
        </div>
      )}
    </AnimatePresence>
  );
}
