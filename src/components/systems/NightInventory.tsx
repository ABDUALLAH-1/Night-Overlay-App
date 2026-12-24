import { useState, useRef, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Send, Zap, Package } from 'lucide-react';
import { toast } from 'sonner';
import { useRegisterWidgetRect } from '@/hooks/useRegisterWidgetRect';
import { useGameStore, EMPTY_INVENTORY } from '@/lib/gameStore';
import type { NearbyPlayer } from '@/lib/gameStore';
import type { TranslationKey } from '@/i18n';
import { choosePhone } from '@/lib/activePhone';
import { sameKind } from '@/lib/inventoryRules';
import { useTranslation } from '@/i18n';
import type { InventoryItem } from '@/types';

const MAX_WEIGHT_KG = 20.0;
const TOTAL_SLOTS = 24; // 3 rows of 8 columns for a balanced horizontal HUD

interface NightInventoryProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenPhone?: () => void;
  onOpenRadio?: () => void;
  onOpenBadge?: () => void;
  /** A dead player gives nothing (the server has no death state). */
  isDead?: boolean;
}

/** The server's refusal codes for giving, in the player's language. */
const GIVE_ERRORS: Record<string, TranslationKey> = {
  jailed: 'ui.inventory.give_jailed',
  target_jailed: 'ui.inventory.give_target_jailed',
  not_giveable: 'ui.inventory.give_not_giveable',
  not_nearby: 'ui.inventory.give_not_nearby',
  position_unavailable: 'ui.inventory.give_position_unavailable',
};

export function NightInventory({
  isOpen,
  onClose,
  onOpenPhone,
  onOpenRadio,
  onOpenBadge,
  isDead = false,
}: NightInventoryProps) {
  const { t } = useTranslation();
  const { activeCharacter, updateInventorySlots, isPolice, transferInventoryItem, nearbyPlayers, useInventoryItem: consumeItem } = useGameStore();
  const slots = activeCharacter.inventory || [...EMPTY_INVENTORY];

  const setSlots = (updater: ((prev: (InventoryItem | null)[]) => (InventoryItem | null)[]) | ((InventoryItem | null)[])) => {
    const nextSlots = typeof updater === 'function' ? updater(slots) : updater;
    updateInventorySlots(nextSlots);
  };

  // The server refused a change: the store already put its copy back.
  useEffect(() => {
    const onRefused = () => toast.error(t('inventory.refused_title'), { description: t('inventory.refused_desc') });
    window.addEventListener('night:inventory-refused', onRefused);
    return () => window.removeEventListener('night:inventory-refused', onRefused);
  }, [t]);

  const [selectedSlot, setSelectedSlot] = useState<number | null>(null);
  const [draggedSlot, setDraggedSlot] = useState<number | null>(null);
  const [dragOverSlot, setDragOverSlot] = useState<number | null>(null);

  // Side-panel Give state
  const [giveSlot, setGiveSlot] = useState<number | null>(null);
  const [giveRecipient, setGiveRecipient] = useState<string>('');
  const [giveAmount, setGiveAmount] = useState<number>(1);
  // null while the server is being asked.
  const [nearby, setNearby] = useState<{ players: NearbyPlayer[]; code?: string; failed: boolean } | null>(null);

  // Action Progress Bar state
  const [actionProgress, setActionProgress] = useState<{ label: string; percent: number } | null>(null);

  const executeActionWithProgress = (duration: number, label: string): Promise<boolean> => {
    return new Promise((resolve) => {
      const startTime = Date.now();
      setActionProgress({ label, percent: 0 });
      const interval = setInterval(() => {
        const elapsed = Date.now() - startTime;
        const pct = Math.min(100, Math.floor((elapsed / duration) * 100));
        setActionProgress({ label, percent: pct });
        if (pct >= 100) {
          clearInterval(interval);
          setTimeout(() => {
            setActionProgress(null);
            resolve(true);
          }, 100);
        }
      }, 40);
    });
  };

  // Calculate total weight
  const totalWeight = Number(
    slots
      .reduce((acc, item) => acc + (item ? item.weight * item.count : 0), 0)
      .toFixed(1)
  );

  const weightPercentage = Math.min(100, Math.round((totalWeight / MAX_WEIGHT_KG) * 100));

  // Drag & Drop Handlers
  const handleDragStart = (e: React.DragEvent, index: number) => {
    if (!slots[index]) {
      e.preventDefault();
      return;
    }
    setDraggedSlot(index);
    setGiveSlot(null);
    setSelectedSlot(null);
    e.dataTransfer.setData('text/plain', String(index));
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleDragOver = (e: React.DragEvent, index: number) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (dragOverSlot !== index) {
      setDragOverSlot(index);
    }
  };

  const handleDragLeave = () => {
    setDragOverSlot(null);
  };

  const handleDrop = (targetIndex: number) => {
    if (draggedSlot === null || draggedSlot === targetIndex) {
      setDraggedSlot(null);
      setDragOverSlot(null);
      return;
    }

    setSlots((prev) => {
      const copy = [...prev];
      const sourceItem = copy[draggedSlot];
      const targetItem = copy[targetIndex];

      if (!sourceItem) return copy;

      // Same item with the same metadata: merge stacks (the server allows it)
      if (targetItem && sameKind(targetItem, sourceItem)) {
        copy[targetIndex] = {
          ...targetItem,
          count: targetItem.count + sourceItem.count,
        };
        copy[draggedSlot] = null;
      } else {
        // Swap or move to empty slot
        copy[targetIndex] = sourceItem;
        copy[draggedSlot] = targetItem;
      }

      return copy;
    });

    // If active slot was moved, keep selection synced
    if (selectedSlot === draggedSlot) {
      setSelectedSlot(targetIndex);
    } else if (selectedSlot === targetIndex) {
      setSelectedSlot(draggedSlot);
    }

    if (giveSlot === draggedSlot) {
      setGiveSlot(targetIndex);
    } else if (giveSlot === targetIndex) {
      setGiveSlot(draggedSlot);
    }

    setDraggedSlot(null);
    setDragOverSlot(null);
  };

  const giveError = (code: string | undefined): string | undefined => {
    const key = code && Object.hasOwn(GIVE_ERRORS, code) ? GIVE_ERRORS[code] : undefined;
    return key ? t(key) : undefined;
  };

  const loadNearby = async () => {
    setNearby(null);
    setGiveRecipient('');
    const res = await nearbyPlayers();
    setNearby({ players: res.players, code: res.code, failed: !res.success });
  };

  // Open the side give panel
  const handleOpenGive = (index: number) => {
    const item = slots[index];
    if (!item) return;
    setGiveSlot(index);
    setGiveAmount(1);
    setSelectedSlot(null);
    void loadNearby();
  };

  // Confirm Give Item action from the side panel (Atomic physical instance transfer)
  const handleConfirmGive = async () => {
    if (giveSlot === null) return;
    const item = slots[giveSlot];
    if (!item) return;

    if (isDead) {
      toast.error(t('ui.inventory.transfer_failed'), { description: t('ui.inventory.give_dead') });
      return;
    }

    const trimmedId = giveRecipient;
    if (!trimmedId) {
      toast.error(t('ui.inventory.validation_error'), {
        description: t('ui.inventory.pick_recipient'),
      });
      return;
    }

    const safeAmount = Math.max(1, Math.min(giveAmount, item.count));

    const res = await transferInventoryItem(trimmedId, giveSlot, safeAmount);
    if (res.success) {
      toast.success(t('ui.inventory.item_transferred'), {
        description:
          t('ui.inventory.transferred_x_safe_amount_label', { safe_amount: safeAmount, label: item.label, trimmed_id: trimmedId }),
      });
      setGiveSlot(null);
      setGiveRecipient('');
    } else {
      toast.error(t('ui.inventory.transfer_failed'), {
        description: giveError(res.code) || res.error || t('ui.inventory.could_not_transfer_item_to'),
      });
    }
  };

  // Handle using an item
  const handleUseItem = async (index: number) => {
    const item = slots[index];
    if (!item) return;

    setSelectedSlot(null);
    setGiveSlot(null);

    const nameLower = item.name.toLowerCase();

    // 1. Phone item: opens phone UI, does not consume item
    if (nameLower.includes('phone')) {
      if (item.useTime && item.useTime > 0) {
        await executeActionWithProgress(item.useTime, 'Opening Night Phone...');
      }
      choosePhone(activeCharacter.citizenId, item);
      onOpenPhone?.();
      return;
    }

    // 2. Radio item: opens tactical radio UI, does not consume item
    if (nameLower.includes('radio')) {
      if (item.useTime && item.useTime > 0) {
        await executeActionWithProgress(item.useTime, 'Connecting Radio Comms...');
      }
      onOpenRadio?.();
      return;
    }

    // 3. Police Badge / ID Card: opens badge or civilian ID UI, does not consume item
    if (nameLower.includes('badge') || nameLower.includes('id_card') || nameLower.includes('id card')) {
      if (nameLower.includes('badge') && !nameLower.includes('id') && !isPolice()) {
        toast.error(t('ui.inventory.security_clearance'), {
          description: t('ui.inventory.police_badge_is_reserved_for'),
        });
        return;
      }
      if (item.useTime && item.useTime > 0) {
        await executeActionWithProgress(
          item.useTime,
          isPolice()
            ? 'Displaying Police Badge...'
            : t('ui.inventory.displaying_national_id_card')
        );
      }
      onOpenBadge?.();
      return;
    }

    // Consumable items: progress bar then consume
    if (item.useTime && item.useTime > 0) {
      await executeActionWithProgress(item.useTime, `Using ${item.label}...`);
    }

    // The server removes one and applies the effect.
    const res = await consumeItem(index);
    if (res.success) {
      toast.info(t('inventory.item_used'), { description: t('inventory.item_used_desc', { label: item.label }) });
    } else {
      toast.error(t('inventory.use_failed'), {
        description: res.error === 'not_available' ? t('inventory.use_not_available') : res.error || t('inventory.use_failed'),
      });
    }
  };

  const occupiedCount = slots.filter(Boolean).length;
  const activeItem = selectedSlot !== null ? slots[selectedSlot] : null;
  const giveItem = giveSlot !== null ? slots[giveSlot] : null;

  const inventoryRef = useRef<HTMLDivElement>(null);
  useRegisterWidgetRect('inventory', isOpen, inventoryRef, `${occupiedCount}-${selectedSlot}-${giveSlot}`);

  return (
    <>
      <AnimatePresence>
        {isOpen && (
          <div className="fixed inset-0 z-[9990] flex items-center justify-center pointer-events-none">
            {/* Positioned horizontally across bottom-center (Minecraft HUD style) */}
            <motion.div
              ref={inventoryRef}
              initial={{ opacity: 0, scale: 0.95, y: 30 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 30 }}
              transition={{ type: 'spring', damping: 25, stiffness: 350 }}
              className="pointer-events-auto mt-44 flex items-stretch gap-2.5 select-none"
            >
              {/* Left Box: Main Widescreen Inventory Container */}
              <div className="flex flex-col items-center">
                {/* Top Glowing Accent Line in primary */}
                <div className="w-[516px] h-[2px] bg-gradient-to-r from-transparent via-primary to-transparent shadow-[0_0_12px_var(--primary)]" />

                <div
                  className="w-[516px] rounded-xl p-3 flex flex-col gap-2.5 backdrop-blur-md shadow-2xl relative h-full bg-card/95 border border-border"
                >
                  {/* Header: Clean Icon, Title, Slots count, Weight indicator, and Close */}
                  <div className="flex items-center justify-between px-1 pb-1.5 border-b border-border">
                    {/* Left: Modern Box Icon + Title */}
                    <div className="flex items-center gap-2">
                      <Package size={17} className="text-primary" />
                      <span className="text-xs font-black text-foreground tracking-widest uppercase">
                        NIGHTINVENTORY
                      </span>
                    </div>

                    {/* Center: Slots count & Live Weight System */}
                    <div className="flex items-center gap-3">
                      {/* Slots Count */}
                      <span className="text-xs text-muted-foreground font-mono font-medium">
                        <strong className="text-foreground">{occupiedCount}</strong>/{TOTAL_SLOTS} Slots
                      </span>

                      <span className="text-border text-xs">|</span>

                      {/* Weight Tracker */}
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`text-xs font-mono font-semibold ${
                            totalWeight > MAX_WEIGHT_KG * 0.85
                              ? 'text-destructive'
                              : 'text-primary'
                          }`}
                        >
                          {totalWeight} / {MAX_WEIGHT_KG.toFixed(1)} kg
                        </span>

                        {/* Weight Progress Mini Bar */}
                        <div className="w-14 h-1.5 rounded-full bg-muted overflow-hidden ml-0.5">
                          <div
                            className={`h-full transition-all duration-300 ${
                              weightPercentage > 85 ? 'bg-destructive' : 'bg-primary'
                            }`}
                            style={{ width: `${weightPercentage}%` }}
                          />
                        </div>
                      </div>
                    </div>

                    {/* Right: Keybind hint & Close Button */}
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] text-muted-foreground font-mono">TAB / ESC</span>
                      <button
                        onClick={onClose}
                        className="text-muted-foreground hover:text-foreground p-1 rounded-md hover:bg-muted transition"
                      >
                        <X size={14} />
                      </button>
                    </div>
                  </div>

                  {/* 3 Rows × 8 Columns Horizontal Grid (24 Slots) */}
                  <div className="grid grid-cols-8 gap-1.5 relative">
                    {slots.slice(0, TOTAL_SLOTS).map((item, index) => {
                      const isSelected = selectedSlot === index;
                      const isBeingGiven = giveSlot === index;
                      const isDragging = draggedSlot === index;
                      const isDragOver = dragOverSlot === index;

                      return (
                        <div
                          key={index}
                          draggable={Boolean(item)}
                          onDragStart={(e) => handleDragStart(e, index)}
                          onDragOver={(e) => handleDragOver(e, index)}
                          onDragLeave={handleDragLeave}
                          onDrop={() => handleDrop(index)}
                          onClick={() => {
                            if (item) {
                              setSelectedSlot(isSelected ? null : index);
                              if (giveSlot !== null && giveSlot !== index) {
                                setGiveSlot(null);
                              }
                            } else {
                              setSelectedSlot(null);
                            }
                          }}
                          className={`relative w-[57px] h-[57px] rounded-lg flex items-center justify-center cursor-pointer transition-all duration-150 group
                            ${item ? 'hover:scale-[1.04] active:scale-95' : 'opacity-40 hover:opacity-60'}
                            ${isDragging ? 'opacity-30 scale-90' : ''}
                            ${
                              isDragOver
                                ? 'border-2 border-primary bg-primary/30 shadow-[0_0_12px_var(--primary)]'
                                : isBeingGiven || isSelected
                                ? 'border-2 border-primary shadow-[0_0_12px_var(--primary)] bg-primary/20'
                                : 'border border-border bg-muted/20 hover:border-border/80 hover:bg-muted/40'
                            }
                          `}
                        >
                          {item ? (
                            <>
                              {/* Item Icon */}
                              <span className="text-2xl filter drop-shadow-md transition-transform group-hover:scale-110">
                                {item.icon}
                              </span>

                              {/* Item Counter Badge in Bottom-Right Corner */}
                              <span
                                className="absolute bottom-1 right-1 text-[10px] font-mono font-black px-1 py-[0.5px] rounded tracking-tight text-foreground pointer-events-none bg-background/90"
                              >
                                x{item.count}
                              </span>

                              {/* Weight badge in top-left corner */}
                              <span className="absolute top-1 left-1 text-[8.5px] font-mono font-medium text-muted-foreground pointer-events-none">
                                {(item.weight * item.count).toFixed(1)}kg
                              </span>
                            </>
                          ) : (
                            <div className="w-1.5 h-1.5 rounded-full bg-border" />
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {/* Mini Popover for Selected Item (Use / Give buttons) */}
                  <AnimatePresence>
                    {activeItem && selectedSlot !== null && (
                      <motion.div
                        initial={{ opacity: 0, y: -6 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -6 }}
                        className="mt-0.5 p-2 rounded-lg bg-card border border-primary/40 flex items-center justify-between gap-3 shadow-lg"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-lg">{activeItem.icon}</span>
                          <div className="flex flex-col min-w-0">
                            <span className="text-xs font-bold text-foreground truncate">
                              {activeItem.label}
                            </span>
                            <span className="text-[10px] text-muted-foreground truncate">
                              {(activeItem.weight * activeItem.count).toFixed(1)}kg ({activeItem.weight}kg each) • {activeItem.description}
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            onClick={() => handleUseItem(selectedSlot)}
                            className="px-3 py-1 bg-primary hover:bg-primary/90 text-primary-foreground rounded text-[11px] font-bold flex items-center gap-1 transition shadow-sm"
                          >
                            <Zap size={12} /> Use
                          </button>
                          <button
                            onClick={() => handleOpenGive(selectedSlot)}
                            className="px-3 py-1 bg-muted hover:bg-muted/80 text-foreground rounded text-[11px] font-bold flex items-center gap-1 border border-border transition"
                          >
                            <Send size={12} /> Give
                          </button>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              </div>

              {/* Right Side Panel: Give Item */}
              <AnimatePresence>
                {giveSlot !== null && giveItem && (
                  <motion.div
                    initial={{ opacity: 0, x: -15, width: 0 }}
                    animate={{ opacity: 1, x: 0, width: 230 }}
                    exit={{ opacity: 0, x: -15, width: 0 }}
                    transition={{ type: 'spring', damping: 26, stiffness: 350 }}
                    className="overflow-hidden flex flex-col self-stretch"
                  >
                    {/* Top Glowing Accent Line in primary */}
                    <div className="w-[230px] h-[2px] bg-gradient-to-r from-transparent via-primary to-transparent shadow-[0_0_12px_var(--primary)]" />

                    <div
                      className="w-[230px] flex-1 rounded-xl p-3 flex flex-col justify-between backdrop-blur-md shadow-2xl relative bg-card/95 border border-border"
                    >
                      <div className="flex flex-col gap-2.5">
                        {/* Give Header */}
                        <div className="flex items-center justify-between border-b border-border pb-1.5">
                          <span className="text-xs font-black text-foreground uppercase tracking-wider flex items-center gap-1.5">
                            <Send size={13} className="text-primary" /> Give Item
                          </span>
                          <button
                            onClick={() => setGiveSlot(null)}
                            className="text-muted-foreground hover:text-foreground p-0.5 rounded transition"
                          >
                            <X size={13} />
                          </button>
                        </div>

                        {/* Selected Item Info Badge */}
                        <div className="flex items-center gap-2 p-2 rounded-lg bg-muted/40 border border-border">
                          <span className="text-2xl filter drop-shadow-sm">{giveItem.icon}</span>
                          <div className="flex flex-col min-w-0">
                            <span className="text-xs font-bold text-foreground truncate">
                              {giveItem.label}
                            </span>
                            <span className="text-[10px] text-primary font-mono font-semibold">
                              Available: x{giveItem.count}
                            </span>
                          </div>
                        </div>

                        {/* Recipient: only players standing close by */}
                        <div className="flex flex-col gap-1">
                          <div className="flex items-center justify-between">
                            <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                              {t('ui.inventory.nearby_title')}
                            </span>
                            <button
                              type="button"
                              onClick={() => void loadNearby()}
                              className="text-[9px] font-bold text-primary hover:underline uppercase"
                            >
                              {t('ui.inventory.nearby_refresh')}
                            </button>
                          </div>
                          {nearby === null ? (
                            <span className="text-[10px] text-muted-foreground">{t('ui.inventory.nearby_loading')}</span>
                          ) : nearby.players.length === 0 ? (
                            <span className="text-[10px] text-muted-foreground">
                              {nearby.failed
                                ? giveError(nearby.code) || t('ui.inventory.nearby_failed')
                                : t('ui.inventory.nearby_none')}
                            </span>
                          ) : (
                            <div className="flex flex-col gap-1 max-h-28 overflow-y-auto">
                              {nearby.players.map((player) => (
                                <button
                                  key={player.citizenId}
                                  type="button"
                                  aria-pressed={giveRecipient === player.citizenId}
                                  onClick={() => setGiveRecipient(player.citizenId)}
                                  className={`flex items-center justify-between gap-2 px-2 py-1 rounded-md border text-xs transition ${
                                    giveRecipient === player.citizenId
                                      ? 'border-primary bg-primary/15 text-foreground'
                                      : 'border-border bg-background text-muted-foreground hover:text-foreground'
                                  }`}
                                >
                                  <span className="truncate">{player.name}</span>
                                  <span className="font-mono text-[10px]" dir="ltr">#{player.citizenId}</span>
                                </button>
                              ))}
                            </div>
                          )}
                        </div>

                        {/* Amount Selection with - / + & Max */}
                        <div className="flex flex-col gap-1">
                          <div className="flex items-center justify-between">
                            <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                              AMOUNT (MAX {giveItem.count}) *
                            </label>
                            <button
                              type="button"
                              onClick={() => setGiveAmount(giveItem.count)}
                              className="text-[9px] font-bold text-primary hover:underline uppercase"
                            >
                              Max ({giveItem.count})
                            </button>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setGiveAmount((prev) => Math.max(1, prev - 1))}
                              className="w-7 h-7 bg-muted/60 hover:bg-muted active:scale-95 text-foreground rounded-md text-xs font-bold flex items-center justify-center transition border border-border"
                            >
                              -
                            </button>
                            <input
                              type="number"
                              min={1}
                              max={giveItem.count}
                              value={giveAmount}
                              onChange={(e) =>
                                setGiveAmount(
                                  Math.max(1, Math.min(giveItem.count, Number(e.target.value) || 1))
                                )
                              }
                              className="flex-1 bg-background border border-border focus:border-primary text-center text-foreground text-xs py-1 rounded-md outline-none font-mono font-bold"
                            />
                            <button
                              type="button"
                              onClick={() => setGiveAmount((prev) => Math.min(giveItem.count, prev + 1))}
                              className="w-7 h-7 bg-muted/60 hover:bg-muted active:scale-95 text-foreground rounded-md text-xs font-bold flex items-center justify-center transition border border-border"
                            >
                              +
                            </button>
                          </div>
                        </div>
                      </div>

                      {/* Bottom Action Buttons: Cancel and Confirm */}
                      <div className="flex items-center gap-2 pt-2 border-t border-border mt-3">
                        <button
                          type="button"
                          onClick={() => setGiveSlot(null)}
                          className="flex-1 py-1.5 border border-border hover:bg-muted text-muted-foreground hover:text-foreground rounded-lg text-xs font-bold uppercase tracking-wider transition text-center"
                        >
                          CANCEL
                        </button>
                        <button
                          type="button"
                          onClick={handleConfirmGive}
                          className="flex-1 py-1.5 bg-primary hover:bg-primary/90 active:scale-95 text-primary-foreground rounded-lg text-xs font-bold uppercase tracking-wider transition shadow-[0_0_12px_rgba(66,32,180,0.5)] text-center"
                        >
                          CONFIRM
                        </button>
                      </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
      {/* Visual Action Progress Overlay (Eating, Lockpicking, Badge, Radio) */}
      <AnimatePresence>
        {actionProgress && (
          <div className="fixed bottom-12 left-1/2 -translate-x-1/2 z-[9999] pointer-events-auto">
            <motion.div
              initial={{ opacity: 0, y: 15, scale: 0.95 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 15, scale: 0.95 }}
              className="bg-[#0d0f14]/95 backdrop-blur-xl border border-[#27272a] shadow-2xl p-4 rounded-2xl flex items-center gap-4 text-white select-none"
            >
              <div className="relative size-12 flex items-center justify-center">
                <svg className="size-full -rotate-90" viewBox="0 0 78 78">
                  <circle cx="39" cy="39" r="34" stroke="rgba(255,255,255,0.08)" strokeWidth="6" fill="transparent" />
                  <circle
                    cx="39"
                    cy="39"
                    r="34"
                    stroke="#2563eb"
                    strokeWidth="6"
                    strokeDasharray={213.6}
                    strokeDashoffset={213.6 - (213.6 * actionProgress.percent) / 100}
                    strokeLinecap="round"
                    fill="transparent"
                    style={{ transition: 'stroke-dashoffset 0.05s linear' }}
                  />
                </svg>
                <span className="absolute text-xs font-bold font-mono text-white">{actionProgress.percent}%</span>
              </div>
              <div className="flex flex-col">
                <span className="text-xs font-semibold text-white">{actionProgress.label}</span>
                <span className="text-[11px] text-[#a1a1aa]">Processing...</span>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </>
  );
}
