import { useEffect } from 'react';
import type { AppState } from '@/types';
import type { InteractivePoint } from '@/lib/coordinateEngine';
import { toast } from 'sonner';
import { settingsStore, normalizeKey } from '@/lib/settingsStore';
import { OVERLAY_SYSTEMS, checkModuleAccess } from '@/lib/overlaySystems';
import { getModule } from '@/modules/manifest';
import type { PanelControls } from '@/modules/usePanels';
import { useTranslation, type TranslationKey } from '@/i18n';

type Translate = (key: TranslationKey) => string;

export interface KeybindHandlers {
  appState: AppState;
  hasItem: (name: string) => boolean;
  isPolice: () => boolean;
  isEms: () => boolean;
  isDot: () => boolean;
  can?: (key: string) => boolean;
  nearbyInteractive: InteractivePoint | null;
  panels: PanelControls;
  /** The overlay currently takes the mouse and keyboard. */
  interactive: boolean;
  /** Interactive only because the player pressed "Use Overlay"; no menu is open. */
  interactionIdle: boolean;
  requestInteraction: () => void;
  releaseInteraction: () => void;
}

function closeAllSystems(h: KeybindHandlers) {
  h.panels.closeWhere((m) => Boolean(m.closeWithAll));
}

/**
 * Runs one overlay system (`phone`, `inventory`, `radio`, `map`, `policeHub`,
 * `mdt`, `closeActive`, `settings`, `interact`, `interactMode`) with the
 * roleplay rules. Shared by the in-window keydown handler and the global
 * `hotkey-toggle` event. Returns true when the key press was consumed.
 */
export function runOverlaySystem(system: string, h: KeybindHandlers, t: Translate): boolean {
  // "Use Overlay": the same key gives the mouse and keyboard back to the game.
  if (system === 'interactMode') {
    if (h.interactive) {
      closeAllSystems(h);
      h.releaseInteraction();
    } else {
      h.requestInteraction();
    }
    return true;
  }

  // Escape with no menu open leaves interaction mode instead of opening one.
  if (system === 'settings' && h.interactionIdle) {
    h.releaseInteraction();
    return true;
  }

  // Pause Menu in game; Settings in pre-game menus
  if (system === 'settings') {
    if (h.appState === 'IN_GAME') {
      h.panels.setter('pauseMenu')((prev) => !prev);
    } else {
      h.panels.setter('settings')((prev) => !prev);
    }
    return true;
  }

  if (h.appState !== 'IN_GAME') return false;

  // One key can serve several modules (the department key): the first one the
  // player may open wins, otherwise the first one's refusal is shown.
  const bound = OVERLAY_SYSTEMS.filter((entry) => entry.action === system);
  const toggle = bound.find((entry) => !checkModuleAccess(getModule(entry.id), h)) ?? bound[0];
  if (toggle) {
    const denied = checkModuleAccess(getModule(toggle.id), h);
    if (!denied) {
      h.panels.setter(toggle.id)((prev) => !prev);
    } else if (denied.title && denied.description) {
      toast.error(t(denied.title), { description: t(denied.description) });
    }
    return true;
  }

  switch (system) {
    case 'closeActive':
      closeAllSystems(h);
      h.releaseInteraction();
      return true;

    // Coordinate gated: only near an ATM or the dealership
    case 'interact':
      if (h.nearbyInteractive?.type === 'atm') {
        h.panels.setter('atm')((prev) => !prev);
        return true;
      }
      if (h.nearbyInteractive?.type === 'vehicleshop') {
        h.panels.setter('vehicleShop')((prev) => !prev);
        return true;
      }
      return false;

    default:
      return false;
  }
}

/**
 * In-window keys (the overlay has focus). Roleplay rules:
 * 1. Phone, radio and badge need the item in the inventory.
 * 2. Police hub and MDT need the police job, the EMS hub the EMS job, the DOT MDT the DOT job.
 * 3. [E] interacts only near an ATM or the dealership (permanently locked).
 * 4. Other keys come from settingsStore.
 * 5. Escape opens and closes the pause menu, or leaves interaction mode.
 */
export function useOverlayKeybinds(handlers: KeybindHandlers) {
  const { t } = useTranslation();

  useEffect(() => {
    const { appState } = handlers;

    const handleKey = (e: KeyboardEvent) => {
      const pressedKey = normalizeKey(e.key);

      if (pressedKey === normalizeKey(settingsStore.getKey('interactMode'))) {
        e.preventDefault();
        runOverlaySystem('interactMode', handlers, t);
        return;
      }

      if (appState !== 'IN_GAME') {
        if (e.key === 'Escape' && handlers.interactionIdle) {
          e.preventDefault();
          handlers.releaseInteraction();
        }
        return;
      }

      const activeTag = document.activeElement?.tagName;
      const isInputActive =
        activeTag === 'INPUT' ||
        activeTag === 'TEXTAREA' ||
        (document.activeElement as HTMLElement)?.isContentEditable;

      // ─── 0. Pause Menu / Settings (Escape or the configured key) ───
      const settingsKey = normalizeKey(settingsStore.getKey('settings'));
      if ((e.key === 'Escape' || pressedKey === settingsKey) && !isInputActive) {
        e.preventDefault();
        runOverlaySystem('settings', handlers, t);
        return;
      }

      // ─── 0.1 Close active window (works while typing, without swallowing the key) ───
      if (pressedKey === normalizeKey(settingsStore.getKey('closeActive'))) {
        runOverlaySystem('closeActive', handlers, t);
        return;
      }

      // If typing in any input/textarea, do not trigger gameplay keybinds
      if (isInputActive) return;

      // ─── 1-7. Systems; [E] is permanently locked to interaction ───
      const system =
        OVERLAY_SYSTEMS.find((entry) => pressedKey === normalizeKey(settingsStore.getKey(entry.action)))?.action ??
        (pressedKey === 'e' ? 'interact' : null);
      if (system && runOverlaySystem(system, handlers, t)) {
        e.preventDefault();
      }
    };

    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [handlers, t]);
}
