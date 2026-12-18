import { useState, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  ChevronUp,
  ChevronDown,
  Car,
  Shield,
  Skull,
  CreditCard,
  Package,
  Smartphone,
  Radio,
  Building2,
  Laptop,
  PlusCircle,
  MapPin,
  UserCheck,
  Map,
  Settings,
  Sliders,
  X,
  PenTool,
  LogOut,
} from 'lucide-react';
import { useRegisterWidgetRect } from '@/hooks/useRegisterWidgetRect';
import { useGameStore } from '@/lib/gameStore';
import { sound } from '@/lib/soundManager';
import { toast } from 'sonner';
import { coordinateEngine, useCoordinates } from '@/lib/coordinateEngine';
import { useTranslation } from '@/i18n';

interface DevMenuBarProps {
  onClose?: () => void;
  onToggleATM: () => void;
  onToggleDealership: () => void;
  onTogglePhone: () => void;
  onToggleInventory: () => void;
  onToggleBadge: () => void;
  onToggleRadio: () => void;
  onTogglePoliceHub: () => void;
  onToggleMDT: () => void;
  onToggleDeath: () => void;
  onToggleMap: () => void;
  onToggleSettings?: () => void;
  onTogglePauseMenu?: () => void;
  onToggleMapEditor?: () => void;
}

export function DevMenuBar({
  onClose,
  onToggleATM,
  onToggleDealership,
  onTogglePhone,
  onToggleInventory,
  onToggleBadge,
  onToggleRadio,
  onTogglePoliceHub,
  onToggleMDT,
  onToggleDeath,
  onToggleMap,
  onToggleSettings,
  onTogglePauseMenu,
  onToggleMapEditor,
}: DevMenuBarProps) {
  const [isExpanded, setIsExpanded] = useState(false);
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);
  const { grantDevCash, activeCharacter, isPolice, setJob, toggleInventoryItem, hasItem } =
    useGameStore();
  const { x, z, activeZoneDetails } = useCoordinates();

  useRegisterWidgetRect('devMenuBar', true, containerRef, String(isExpanded));

  const handleQuickCash = async (amt: number) => {
    const res = await grantDevCash(amt);
    if (!res.success) {
      toast.error('Dev Sandbox', { description: res.error || 'The server refused the grant.' });
      return;
    }
    sound.cash();
    toast.success('Dev Sandbox', {
      description: `Added $${amt.toLocaleString()} cash!`,
    });
  };

  const isCop = isPolice();

  return (
    <div
      ref={containerRef}
      className="fixed bottom-3 left-1/2 -translate-x-1/2 z-[9000] flex flex-col items-center pointer-events-auto select-none"
    >
      {/* Expanded Quick Actions Drawer */}
      <AnimatePresence>
        {isExpanded && (
          <motion.div
            initial={{ opacity: 0, y: 15, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 15, scale: 0.95 }}
            transition={{ duration: 0.18, ease: 'easeOut' }}
            className="mb-2 bg-card/95 backdrop-blur-md border border-border rounded-2xl p-3.5 shadow-2xl flex flex-col gap-3 max-w-[95vw] text-foreground"
            style={{ minWidth: 720 }}
          >
            {/* Top Row: System Launchers */}
            <div>
              <div className="flex items-center justify-between px-1 mb-1.5 text-[10.5px] font-bold text-muted-foreground tracking-wider uppercase">
                <div className="flex items-center gap-2">
                  <span>Direct Feature Triggers</span>
                  <span className="px-1.5 py-0.5 rounded bg-primary/20 text-primary font-mono text-[9px] border border-primary/30">
                    Ctrl+Shift+D
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-muted-foreground font-mono text-[10px]">
                    Pos: ({Math.round(x)}, {Math.round(z)}) &bull;{' '}
                    {activeZoneDetails?.name || 'Open County'}
                  </span>
                  {onClose && (
                    <button
                      onClick={onClose}
                      className="p-1 rounded-md bg-muted/40 hover:bg-white/10 text-muted-foreground hover:text-white transition border border-border"
                      title={t('ui.dev_menu_bar.hide_dev_toolbar_ctrl_shift')}
                    >
                      <X size={13} />
                    </button>
                  )}
                  <button
                    onClick={() => {
                      if (window.nightosAPI?.quit) {
                        window.nightosAPI.quit();
                      } else {
                        window.close();
                      }
                    }}
                    className="p-1 rounded-md bg-destructive/15 hover:bg-destructive/30 text-destructive transition border border-destructive/30"
                    title={t('ui.dev_menu_bar.quit_nightos_application')}
                  >
                    <LogOut size={13} />
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-4 sm:grid-cols-12 gap-1.5">
                {[
                  { label: 'MapEditor', key: 'Admin', icon: <PenTool size={13} />, action: onToggleMapEditor || (() => {}), color: 'text-emerald-400' },
                  { label: 'NightMap', key: 'F3', icon: <Map size={13} />, action: onToggleMap, color: 'text-violet-400' },
                  { label: 'NightInventory', key: 'F2', icon: <Package size={13} />, action: onToggleInventory, color: 'text-teal-400' },
                  { label: 'NightPhone', key: 'F1', icon: <Smartphone size={13} />, action: onTogglePhone, color: 'text-indigo-400' },
                  { label: 'NightRadio', key: 'F5', icon: <Radio size={13} />, action: onToggleRadio, color: 'text-orange-400' },
                  { label: 'NightBadge', key: 'Use Item', icon: <Shield size={13} />, action: onToggleBadge, color: 'text-amber-400' },
                  { label: 'NightPoliceHub', key: 'F10', icon: <Building2 size={13} />, action: onTogglePoliceHub, color: 'text-blue-500' },
                  { label: 'NightMDT', key: 'F6', icon: <Laptop size={13} />, action: onToggleMDT, color: 'text-cyan-400' },
                  { label: 'NightATM', key: '[E]', icon: <CreditCard size={13} />, action: onToggleATM, color: 'text-blue-400' },
                  { label: 'NightDealership', key: '[E]', icon: <Car size={13} />, action: onToggleDealership, color: 'text-emerald-400' },
                  { label: 'NightPauseMenu', key: 'ESC', icon: <Sliders size={13} />, action: onTogglePauseMenu || (() => {}), color: 'text-amber-400' },
                  { label: 'NightSettings', key: 'Settings', icon: <Settings size={13} />, action: onToggleSettings || (() => {}), color: 'text-cyan-300' },
                  { label: 'NightDeath', key: 'ERLC Kill', icon: <Skull size={13} />, action: onToggleDeath, color: 'text-rose-400' },
                ].map((item) => (
                  <button
                    key={item.label}
                    onClick={() => {
                      sound.click();
                      item.action();
                    }}
                    className="flex flex-col items-center justify-center p-2 rounded-xl bg-white/5 hover:bg-white/10 active:scale-95 transition border border-white/5 hover:border-white/15 group"
                    title={`Trigger ${item.label} (${item.key})`}
                  >
                    <span className={`${item.color} group-hover:scale-110 transition mb-1`}>
                      {item.icon}
                    </span>
                    <span className="text-[10px] font-bold text-white/90">{item.label}</span>
                    <span className="text-[9px] font-mono text-white/40">{item.key}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* GPS Teleporter & Coordinate Verification */}
            <div className="pt-2 border-t border-white/10">
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-[10.5px] font-bold text-white/50 tracking-wider uppercase flex items-center gap-1">
                  <MapPin size={11} className="text-blue-400" /> GPS Teleportation Presets (Night Town RP)
                </span>
              </div>
              <div className="grid grid-cols-6 gap-1.5">
                <button
                  onClick={() => coordinateEngine.teleportToPreset('spawn')}
                  className="px-2 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-xs font-semibold text-zinc-300 border border-white/5 hover:border-white/15"
                >
                  Night Town Plaza
                </button>
                <button
                  onClick={() => coordinateEngine.teleportToPreset('atm')}
                  className="px-2 py-1.5 rounded-lg bg-blue-500/10 hover:bg-blue-500/20 text-xs font-semibold text-blue-300 border border-blue-500/20"
                >
                  NightATM [E]
                </button>
                <button
                  onClick={() => coordinateEngine.teleportToPreset('dealership')}
                  className="px-2 py-1.5 rounded-lg bg-emerald-500/10 hover:bg-emerald-500/20 text-xs font-semibold text-emerald-300 border border-emerald-500/20"
                >
                  NightDealership [E]
                </button>
                <button
                  onClick={() => coordinateEngine.teleportToPreset('safe_hq')}
                  className="px-2 py-1.5 rounded-lg bg-indigo-500/10 hover:bg-indigo-500/20 text-xs font-semibold text-indigo-300 border border-indigo-500/20"
                >
                  NightPoliceHub
                </button>
                <button
                  onClick={() => coordinateEngine.teleportToPreset('red_bank')}
                  className="px-2 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-xs font-semibold text-rose-300 border border-rose-500/20"
                >
                  Bank Vault (Red)
                </button>
                <button
                  onClick={() => coordinateEngine.teleportToPreset('red_jewelry')}
                  className="px-2 py-1.5 rounded-lg bg-amber-500/10 hover:bg-amber-500/20 text-xs font-semibold text-amber-300 border border-amber-500/20"
                >
                  Jewelry (Red)
                </button>
              </div>
            </div>

            {/* Bottom Row: Team & Inventory Item Gate Sandbox */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-white/10 text-xs">
              {/* Team Switcher & Inventory Item Toggles */}
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-semibold text-white/60">Team Gate:</span>
                <button
                  onClick={() => {
                    const newJob = isCop
                      ? { name: 'civilian', label: 'Civilian Citizen', grade: 0, gradeName: 'Citizen', isDuty: false }
                      : { name: 'police', label: 'Night Town Police Department', grade: 2, gradeName: 'Officer II', isDuty: true };
                    setJob(newJob);
                    toast.info('Roleplay Team Updated', {
                      description: isCop ? 'Switched to Civilian' : 'Switched to Night Town Police',
                    });
                  }}
                  className={`px-2.5 py-1 rounded-lg font-bold transition active:scale-95 flex items-center gap-1 border ${
                    isCop
                      ? 'bg-blue-600 text-white border-blue-400'
                      : 'bg-white/5 text-zinc-300 border-white/10'
                  }`}
                >
                  <UserCheck size={12} /> {isCop ? 'Night Town Police' : 'Civilian (No Badge)'}
                </button>

                {/* Inventory Item Toggles */}
                <div className="flex items-center gap-1 ml-auto">
                  <span className="text-[10px] text-zinc-400">Bag:</span>
                  <button
                    onClick={async () => {
                      const had = hasItem('phone');
                      const res = await toggleInventoryItem('phone');
                      if (res.success) {
                        toast.info('Inventory Item', { description: had ? 'Removed NightPhone from Bag' : 'Added NightPhone to Bag' });
                      } else {
                        toast.error('Inventory Item', { description: `The server refused: ${res.error}` });
                      }
                    }}
                    className={`px-2 py-0.5 rounded text-[10px] font-mono border ${
                      hasItem('phone') ? 'bg-indigo-500/20 text-indigo-300 border-indigo-500/40' : 'bg-white/5 text-zinc-500 border-white/5'
                    }`}
                  >
                    NightPhone {hasItem('phone') ? '✓' : '✗'}
                  </button>
                  <button
                    onClick={async () => {
                      const had = hasItem('radio');
                      const res = await toggleInventoryItem('radio');
                      if (res.success) {
                        toast.info('Inventory Item', { description: had ? 'Removed NightRadio from Bag' : 'Added NightRadio to Bag' });
                      } else {
                        toast.error('Inventory Item', { description: `The server refused: ${res.error}` });
                      }
                    }}
                    className={`px-2 py-0.5 rounded text-[10px] font-mono border ${
                      hasItem('radio') ? 'bg-orange-500/20 text-orange-300 border-orange-500/40' : 'bg-white/5 text-zinc-500 border-white/5'
                    }`}
                  >
                    NightRadio {hasItem('radio') ? '✓' : '✗'}
                  </button>
                  <button
                    onClick={async () => {
                      const had = hasItem('police_badge');
                      const res = await toggleInventoryItem('police_badge');
                      if (res.success) {
                        toast.info('Inventory Item', { description: had ? 'Removed NightBadge from Bag' : 'Added NightBadge to Bag' });
                      } else {
                        toast.error('Inventory Item', { description: `The server refused: ${res.error}` });
                      }
                    }}
                    className={`px-2 py-0.5 rounded text-[10px] font-mono border ${
                      hasItem('police_badge') ? 'bg-amber-500/20 text-amber-300 border-amber-500/40' : 'bg-white/5 text-zinc-500 border-white/5'
                    }`}
                  >
                    NightBadge {hasItem('police_badge') ? '✓' : '✗'}
                  </button>
                </div>
              </div>

              {/* Economy Controls & Zones */}
              <div className="flex items-center justify-end gap-2">
                <span className="text-[11px] font-semibold text-white/60">Economy:</span>
                <button
                  onClick={() => handleQuickCash(1000)}
                  className="px-2 py-1 bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/30 text-emerald-400 rounded-lg text-xs font-bold transition active:scale-95 flex items-center gap-1"
                >
                  <PlusCircle size={12} /> +$1K
                </button>
                <button
                  onClick={() => handleQuickCash(25000)}
                  className="px-2 py-1 bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/30 text-emerald-400 rounded-lg text-xs font-bold transition active:scale-95 flex items-center gap-1"
                >
                  <PlusCircle size={12} /> +$25K
                </button>
                <span className="text-[10px] font-mono text-white/40 ml-2">
                  ${activeCharacter.cash.toLocaleString()}
                </span>
              </div>

              {/* Database Reset */}
              <div className="flex items-center justify-end gap-2 pt-1 border-t border-white/5">
                <span className="text-[11px] font-semibold text-rose-400/70">⚠ DB:</span>
                <button
                  onClick={async () => {
                    if (!window.confirm('🗑️ Reset ALL MongoDB data? This is irreversible!')) return;
                    const api = window.nightosAPI;
                    if (!api?.db?.resetDatabase) {
                      toast.error('NightDB', { description: 'Reset function not available' });
                      return;
                    }
                    toast.info('NightDB', { description: 'Resetting database...' });
                    const result = await api.db.resetDatabase();
                    if (result.success) {
                      toast.success('NightDB ✓', { description: `Database cleared (${result.dropped.length} collections)` });
                    } else {
                      toast.error('NightDB ✗', { description: result.error || 'Failed to reset database' });
                    }
                  }}
                  className="px-2 py-1 bg-rose-500/10 hover:bg-rose-500/25 border border-rose-500/30 text-rose-400 rounded-lg text-xs font-bold transition active:scale-95 flex items-center gap-1"
                >
                  🗑️ Reset DB
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Collapsible Toggle Pill & Close Button */}
      <div className="flex items-center gap-1.5">
        <button
          onClick={() => {
            sound.click();
            setIsExpanded((prev) => !prev);
          }}
          className="px-4 py-1.5 rounded-full bg-[#0d1017]/90 hover:bg-[#151a24] active:scale-95 text-white/80 hover:text-white border border-white/15 backdrop-blur-md shadow-xl flex items-center gap-2 text-xs font-bold tracking-wide transition group"
        >
          <span className="w-2 h-2 rounded-full bg-emerald-400 shadow-[0_0_8px_#34d399]" />
          <span>NightOS Dev &amp; Quick Bar</span>
          {isExpanded ? (
            <ChevronDown size={14} className="text-white/50 group-hover:text-white transition" />
          ) : (
            <ChevronUp size={14} className="text-white/50 group-hover:text-white transition" />
          )}
        </button>
        {onClose && (
          <button
            onClick={onClose}
            className="p-1.5 rounded-full bg-[#0d1017]/90 hover:bg-rose-500/20 active:scale-95 text-zinc-400 hover:text-rose-300 border border-white/15 backdrop-blur-md shadow-xl transition"
            title="Hide Dev Bar (Ctrl+Shift+D)"
          >
            <X size={13} />
          </button>
        )}
      </div>
    </div>
  );
}
