import { useEffect } from 'react';
import type { AppState } from '@/types';
import type { InteractivePoint } from '@/lib/coordinateEngine';
import { toast } from 'sonner';
import { settingsStore, normalizeKey } from '@/lib/settingsStore';
import { useTranslation } from '@/i18n';

interface KeybindHandlers {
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
    const handleKey = (e: KeyboardEvent) => {
      if (appState !== 'IN_GAME') return;

      const activeTag = document.activeElement?.tagName;
      const isInputActive =
        activeTag === 'INPUT' ||
        activeTag === 'TEXTAREA' ||
        (document.activeElement as HTMLElement)?.isContentEditable;

      const pressedKey = normalizeKey(e.key);

      // ─── 0. Pause Menu / Settings (Escape) ───
      // Escape toggles the 3D Pause Menu in game, or Settings in pre-game menus
      const settingsKey = normalizeKey(settingsStore.getKey('settings'));
      if (e.key === 'Escape' || pressedKey === settingsKey) {
        if (!isInputActive) {
          e.preventDefault();
          if (appState === 'IN_GAME' && setPauseMenuOpen) {
            setPauseMenuOpen((prev) => !prev);
          } else {
            setSettingsOpen?.((prev) => !prev);
          }
          return;
        }
      }

      // ─── 0.1 Close active window with configured close key (Default: 'X') ───
      const closeKey = normalizeKey(settingsStore.getKey('closeActive'));
      if (pressedKey === closeKey) {
        setInventoryOpen(false);
        setPhoneOpen(false);
        setAtmOpen(false);
        setPoliceHubOpen(false);
        setMdtOpen(false);
        setBadgeOpen?.(false);
        setVehicleShopOpen?.(false);
        setMapOpen?.(false);
        setSettingsOpen?.(false);
        setPauseMenuOpen?.(false);
        return;
      }

      // If typing in any input/textarea, do not trigger gameplay keybinds
      if (isInputActive) return;

      // ─── 1. NightPhone ─── Toggle (Default: P)
      const phoneKey = normalizeKey(settingsStore.getKey('phone'));
      if (pressedKey === phoneKey) {
        e.preventDefault();
        if (!hasItem('phone')) {
          toast.error('NightInventory', {
            description: language === 'ar' ? 'لا تمتلك هاتف NightPhone في حقيبتك!' : 'You do not have a NightPhone in your inventory!',
          });
          return;
        }
        setPhoneOpen((prev) => !prev);
        return;
      }

      // ─── 2. NightInventory ─── Toggle (Default: Tab)
      const inventoryKey = normalizeKey(settingsStore.getKey('inventory'));
      if (pressedKey === inventoryKey) {
        e.preventDefault();
        setInventoryOpen((prev) => !prev);
        return;
      }

      // ─── 3. NightRadio ─── Toggle (Default: F9)
      const radioKey = normalizeKey(settingsStore.getKey('radio'));
      if (pressedKey === radioKey) {
        e.preventDefault();
        if (!hasItem('radio')) {
          toast.error('NightInventory', {
            description: language === 'ar' ? 'لا تمتلك جهاز NightRadio في حقيبتك!' : 'You do not have a NightRadio in your inventory!',
          });
          return;
        }
        setRadioOpen((prev) => !prev);
        return;
      }

      // ─── 4. NightMap 2D / 3D ─── Toggle (Default: M)
      const mapKey = normalizeKey(settingsStore.getKey('map'));
      if (pressedKey === mapKey) {
        e.preventDefault();
        setMapOpen?.((prev) => !prev);
        return;
      }

      // ─── 5. NightPoliceHub ─── Toggle (Team Restricted, Default: F10)
      const policeHubKey = normalizeKey(settingsStore.getKey('policeHub'));
      if (pressedKey === policeHubKey) {
        e.preventDefault();
        if (!isPolice()) {
          toast.error(language === 'ar' ? 'تصريح أمني مرفوض' : 'Access Denied', {
            description: language === 'ar' ? 'نظام NightPoliceHub مصرح لقوات الشرطة فقط!' : 'NightPoliceHub is restricted to police officers only!',
          });
          return;
        }
        setPoliceHubOpen((prev) => !prev);
        return;
      }

      // ─── 6. NightMDT ─── Toggle (Team Restricted, Default: F11)
      const mdtKey = normalizeKey(settingsStore.getKey('mdt'));
      if (pressedKey === mdtKey) {
        e.preventDefault();
        if (!isPolice()) {
          toast.error(language === 'ar' ? 'تصريح أمني مرفوض' : 'Access Denied', {
            description: language === 'ar' ? 'حاسوب العمليات (NightMDT) مصرح لقوات الشرطة فقط!' : 'NightMDT Terminal is restricted to police officers only!',
          });
          return;
        }
        setMdtOpen((prev) => !prev);
        return;
      }

      // ─── 7. Interaction (E) ─── Coordinate Gated for NightATM & NightDealership
      // STRICT RULE: PERMANENTLY LOCKED TO 'e'
      if (pressedKey === 'e') {
        if (!nearbyInteractive) return;

        if (nearbyInteractive.type === 'atm') {
          e.preventDefault();
          setAtmOpen((prev) => !prev);
        } else if (nearbyInteractive.type === 'vehicleshop') {
          e.preventDefault();
          setVehicleShopOpen?.((prev) => !prev);
        }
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
    language,
  ]);
}
