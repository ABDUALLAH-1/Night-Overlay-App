import type { HotkeyIPCEvent, HotkeyAction, VoiceRange } from './types';
import type { LiveKitService } from './LiveKitService';
import { settingsStore, normalizeKey } from '@/lib/settingsStore';

export interface HotkeyManagerCallbacks {
  onPTTChange?: (active: boolean) => void;
  onRadioChange?: (active: boolean) => void;
  onRangeChange?: (range: VoiceRange) => void;
  onSpeakerphoneChange?: (enabled: boolean) => void;
}

/**
 * Renderer-side Hotkey Manager.
 * Receives global OS-level hotkey events forwarded from Electron Main via preload,
 * coordinating AudioEngine cue playback and LiveKitService transmission states.
 */
export class HotkeyManager {
  private liveKitService: LiveKitService;
  private unsubscribeIPC: (() => void) | null = null;
  private callbacks: HotkeyManagerCallbacks = {};
  private isPttActive: boolean = false;
  private isRadioActive: boolean = false;
  private winKeyDownHandler: ((e: KeyboardEvent) => void) | null = null;
  private winKeyUpHandler: ((e: KeyboardEvent) => void) | null = null;

  constructor(liveKitService: LiveKitService, callbacks: HotkeyManagerCallbacks = {}) {
    this.liveKitService = liveKitService;
    this.callbacks = callbacks;
  }

  /**
   * Start listening for global hotkeys exposed by Electron preload and in-window fallback
   */
  public init(): void {
    if (typeof window !== 'undefined' && window.electronAPI?.onVoiceHotkey) {
      if (this.unsubscribeIPC) {
        this.unsubscribeIPC();
      }

      this.unsubscribeIPC = window.electronAPI.onVoiceHotkey((event: HotkeyIPCEvent) => {
        this.handleHotkeyAction(event.action);
      });
      console.log('✓ [HotkeyManager] Subscribed to global voice hotkey events.');
    }

    // Attach in-window listener for browser testing / focused overlay mode
    if (typeof window !== 'undefined') {
      this.winKeyDownHandler = (e: KeyboardEvent) => {
        const activeTag = document.activeElement?.tagName;
        if (activeTag === 'INPUT' || activeTag === 'TEXTAREA' || (document.activeElement as HTMLElement)?.isContentEditable) {
          return;
        }

        const pressed = normalizeKey(e.key);
        const pttKey = normalizeKey(settingsStore.getKey('voicePtt'));
        const radioKey = normalizeKey(settingsStore.getKey('radioPtt'));
        const rangeKey = normalizeKey(settingsStore.getKey('voiceRange'));

        if (pressed === pttKey && !e.repeat) {
          this.handleHotkeyAction('ptt-down');
        } else if (pressed === radioKey && !e.repeat) {
          this.handleHotkeyAction('radio-down');
        } else if (pressed === rangeKey && !e.repeat) {
          this.handleHotkeyAction('toggle-voice-range');
        }
      };

      this.winKeyUpHandler = (e: KeyboardEvent) => {
        const pressed = normalizeKey(e.key);
        const pttKey = normalizeKey(settingsStore.getKey('voicePtt'));
        const radioKey = normalizeKey(settingsStore.getKey('radioPtt'));

        if (pressed === pttKey) {
          this.handleHotkeyAction('ptt-up');
        } else if (pressed === radioKey) {
          this.handleHotkeyAction('radio-up');
        }
      };

      window.addEventListener('keydown', this.winKeyDownHandler);
      window.addEventListener('keyup', this.winKeyUpHandler);
    }
  }

  /**
   * Dispatch action based on OS hotkey event
   */
  public async handleHotkeyAction(action: HotkeyAction): Promise<void> {
    const audioEngine = this.liveKitService.getAudioEngine();

    switch (action) {
      case 'ptt-down': {
        if (this.isPttActive) return;
        this.isPttActive = true;
        await audioEngine.ensureAudioContext();
        // If not in a phone call, ensure audio mode is SPATIAL_2D
        const currentData = this.liveKitService.getLocalData();
        if (currentData.audioMode !== 'PHONE_CALL') {
          this.liveKitService.setAudioMode('SPATIAL_2D');
        }
        await this.liveKitService.setPushToTalk(true);
        this.callbacks.onPTTChange?.(true);
        break;
      }

      case 'ptt-up': {
        if (!this.isPttActive) return;
        this.isPttActive = false;
        await this.liveKitService.setPushToTalk(false);
        this.callbacks.onPTTChange?.(false);
        break;
      }

      case 'radio-down': {
        if (this.isRadioActive) return;
        this.isRadioActive = true;
        // The tactical radio is a separate iframe with its own LiveKit room.
        // This manager only owns proximity voice, so it must never unmute the
        // main-room microphone or switch the proximity audio mode. The UI
        // listens to this flag and forwards `radio:ptt` to the iframe.
        this.callbacks.onRadioChange?.(true);
        break;
      }

      case 'radio-up': {
        if (!this.isRadioActive) return;
        this.isRadioActive = false;
        this.callbacks.onRadioChange?.(false);
        break;
      }

      case 'toggle-voice-range': {
        const newRange = this.liveKitService.cycleVoiceRange();
        console.log(`[HotkeyManager] Voice range toggled to: ${newRange}m`);
        this.callbacks.onRangeChange?.(newRange);
        break;
      }

      case 'toggle-speakerphone': {
        const newState = this.liveKitService.toggleSpeakerphone();
        console.log(`[HotkeyManager] Speakerphone toggled to: ${newState ? 'ON' : 'OFF'}`);
        this.callbacks.onSpeakerphoneChange?.(newState);
        break;
      }

      default:
        console.warn(`[HotkeyManager] Unknown hotkey action: ${action}`);
    }
  }

  /**
   * Set or update callbacks dynamically
   */
  public setCallbacks(callbacks: HotkeyManagerCallbacks): void {
    this.callbacks = { ...this.callbacks, ...callbacks };
  }

  /**
   * Unsubscribe and clean up
   */
  public destroy(): void {
    if (this.unsubscribeIPC) {
      this.unsubscribeIPC();
      this.unsubscribeIPC = null;
    }
    if (typeof window !== 'undefined') {
      if (this.winKeyDownHandler) {
        window.removeEventListener('keydown', this.winKeyDownHandler);
        this.winKeyDownHandler = null;
      }
      if (this.winKeyUpHandler) {
        window.removeEventListener('keyup', this.winKeyUpHandler);
        this.winKeyUpHandler = null;
      }
    }
  }
}
