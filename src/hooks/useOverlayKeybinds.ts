import { useEffect } from 'react';
import type { AppState } from '@/types';
import type { InteractivePoint } from '@/lib/coordinateEngine';
import { toast } from 'sonner';
import { settingsStore, normalizeKey, type KeybindAction } from '@/lib/settingsStore';
import { useTranslation } from '@/i18n';

export interface KeybindHandlers {
  appState: AppState;
  hasItem: (name: string) => boolean;
  isPolice: () => boolean;
  nearbyInteractive: InteractivePoint | null;
  setAtmOpen: (val: boolean | ((prev: boolean) => boolean)) => void;
  setPhoneOpen: (val: boolean | ((prev: boolean) => boolean)) => void;
  setInventoryOpen: (val: boolean | ((prev: boolean) => boolean)) => void;
  setRadioOpen: (val: boolean | ((prev: boolean) => boolean)) => void;
  setPoliceHubOpen: (val: boolean | ((prev: boolean) => boolean)) => void;
  setMdtOpen: (val: boolean | ((prev: boolean) => boolean)) => void;
  setBadgeOpen?: (val: boolean | ((prev: boolean) => boolean)) => void;
  setVehicleShopOpen?: (val: boolean | ((prev: boolean) => boolean)) => void;
  setMapOpen?: (val: boolean | ((prev: boolean) => boolean)) => void;
  setSettingsOpen?: (val: boolean | ((prev: boolean) => boolean)) => void;
  setPauseMenuOpen?: (val: boolean | ((prev: boolean) => boolean)) => void;
}

// Checked in this order, so a legacy duplicate key keeps opening the same system.
const TOGGLE_SYSTEMS: KeybindAction[] = ['phone', 'inventory', 'radio', 'map', 'policeHub', 'mdt'];

/**
 * Runs one overlay system (`phone`, `inventory`, `radio`, `map`, `policeHub`,
 * `mdt`, `closeActive`, `settings`, `interact`) with the roleplay rules.
 * Shared by the in-window keydown handler and the global `hotkey-toggle` event.
 * Returns true when the key press was consumed.
 */
export function runOverlaySystem(system: string, h: KeybindHandlers, language: string): boolean {
  // Pause Menu in game; Settings in pre-game menus
  if (system === 'settings') {
    if (h.appState === 'IN_GAME' && h.setPauseMenuOpen) {
      h.setPauseMenuOpen((prev) => !prev);
    } else {
      h.setSettingsOpen?.((prev) => !prev);
    }
    return true;
  }

  if (h.appState !== 'IN_GAME') return false;

  switch (system) {
    case 'closeActive':
      h.setInventoryOpen(false);
      h.setPhoneOpen(false);
      h.setRadioOpen(false);
      h.setAtmOpen(false);
      h.setPoliceHubOpen(false);
      h.setMdtOpen(false);
      h.setBadgeOpen?.(false);
      h.setVehicleShopOpen?.(false);
      h.setMapOpen?.(false);
      h.setSettingsOpen?.(false);
      h.setPauseMenuOpen?.(false);
      return true;

    case 'phone':
      if (!h.hasItem('phone')) {
        toast.error('NightInventory', {
          description: language === 'ar' ? 'لا تمتلك هاتف NightPhone في حقيبتك!' : 'You do not have a NightPhone in your inventory!',
        });
        return true;
      }
      h.setPhoneOpen((prev) => !prev);
      return true;

    case 'inventory':
      h.setInventoryOpen((prev) => !prev);
      return true;

    case 'radio':
      if (!h.hasItem('radio')) {
        toast.error('NightInventory', {
          description: language === 'ar' ? 'لا تمتلك جهاز NightRadio في حقيبتك!' : 'You do not have a NightRadio in your inventory!',
        });
        return true;
      }
      h.setRadioOpen((prev) => !prev);
      return true;

    case 'map':
      h.setMapOpen?.((prev) => !prev);
      return true;

    case 'policeHub':
      if (!h.isPolice()) {
        toast.error(language === 'ar' ? 'تصريح أمني مرفوض' : 'Access Denied', {
          description: language === 'ar' ? 'نظام NightPoliceHub مصرح لقوات الشرطة فقط!' : 'NightPoliceHub is restricted to police officers only!',
        });
        return true;
      }
      h.setPoliceHubOpen((prev) => !prev);
      return true;

    case 'mdt':
      if (!h.isPolice()) {
        toast.error(language === 'ar' ? 'تصريح أمني مرفوض' : 'Access Denied', {
          description: language === 'ar' ? 'حاسوب العمليات (NightMDT) مصرح لقوات الشرطة فقط!' : 'NightMDT Terminal is restricted to police officers only!',
        });
        return true;
      }
      h.setMdtOpen((prev) => !prev);
      return true;

    // Coordinate gated: only near an ATM or the dealership
    case 'interact':
      if (h.nearbyInteractive?.type === 'atm') {
        h.setAtmOpen((prev) => !prev);
        return true;
      }
      if (h.nearbyInteractive?.type === 'vehicleshop') {
        h.setVehicleShopOpen?.((prev) => !prev);
        return true;
      }
      return false;

    default:
      return false;
  }
}

/**
 * useOverlayKeybinds Hook
 * Strict Roleplay Rule Enforcement:
 * 1. Inventory Items: Phone, Radio, Badge cannot open without physical item in inventory.
 * 2. Team Restrictions: Police Hub & MDT cannot open unless on Police team.
 * 3. Coordinate Interaction: [E] only interacts with ATM/Shops within designated coordinates (PERMANENTLY LOCKED TO 'E').
 * 4. Dynamic Customization: Keys mapped through settingsStore.
 * 5. Escape Key: Strictly reserved for opening and closing the Settings Menu.
 */
export function useOverlayKeybinds({
  appState,
  hasItem,
  isPolice,
  nearbyInteractive,
  setAtmOpen,
  setPhoneOpen,
  setInventoryOpen,
  setRadioOpen,
  setPoliceHubOpen,
  setMdtOpen,
  setBadgeOpen,
  setVehicleShopOpen,
  setMapOpen,
  setSettingsOpen,
  setPauseMenuOpen,
}: KeybindHandlers) {
  const { language } = useTranslation();

  useEffect(() => {
    const handlers: KeybindHandlers = {
      appState,
      hasItem,
      isPolice,
      nearbyInteractive,
      setAtmOpen,
      setPhoneOpen,
      setInventoryOpen,
      setRadioOpen,
      setPoliceHubOpen,
      setMdtOpen,
      setBadgeOpen,
      setVehicleShopOpen,
      setMapOpen,
      setSettingsOpen,
      setPauseMenuOpen,
    };

    const handleKey = (e: KeyboardEvent) => {
      if (appState !== 'IN_GAME') return;

      const activeTag = document.activeElement?.tagName;
      const isInputActive =
        activeTag === 'INPUT' ||
        activeTag === 'TEXTAREA' ||
        (document.activeElement as HTMLElement)?.isContentEditable;

      const pressedKey = normalizeKey(e.key);

      // ─── 0. Pause Menu / Settings (Escape or the configured key) ───
      const settingsKey = normalizeKey(settingsStore.getKey('settings'));
      if ((e.key === 'Escape' || pressedKey === settingsKey) && !isInputActive) {
        e.preventDefault();
        runOverlaySystem('settings', handlers, language);
        return;
      }

      // ─── 0.1 Close active window (works while typing, without swallowing the key) ───
      if (pressedKey === normalizeKey(settingsStore.getKey('closeActive'))) {
        runOverlaySystem('closeActive', handlers, language);
        return;
      }

      // If typing in any input/textarea, do not trigger gameplay keybinds
      if (isInputActive) return;

      // ─── 1-7. Systems; [E] is permanently locked to interaction ───
      const system =
        TOGGLE_SYSTEMS.find((s) => pressedKey === normalizeKey(settingsStore.getKey(s))) ??
        (pressedKey === 'e' ? 'interact' : null);
      if (system && runOverlaySystem(system, handlers, language)) {
        e.preventDefault();
      }
    };

    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [
    appState,
    hasItem,
    isPolice,
    nearbyInteractive,
    setAtmOpen,
    setPhoneOpen,
    setInventoryOpen,
    setRadioOpen,
    setPoliceHubOpen,
    setMdtOpen,
    setBadgeOpen,
    setVehicleShopOpen,
    setMapOpen,
    setSettingsOpen,
    setPauseMenuOpen,
    language,
  ]);
}
