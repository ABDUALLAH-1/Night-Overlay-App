import { useEffect, useRef, useState, useCallback } from 'react';
import { LiveKitService } from '@/voice/LiveKitService';
import { HotkeyManager } from '@/voice/HotkeyManager';
import type { VoiceRange } from '@/voice/types';
import type { CharacterData } from '@/types';
import { toast } from 'sonner';
import { useTranslation } from '@/i18n';

const DEFAULT_LIVEKIT_URL = 'wss://night-town-rp-ph2bsivb.livekit.cloud';

export interface UseVoiceEngineProps {
  appState: string;
  character: CharacterData;
  coords: { x: number; z: number };
}

export interface VoiceEngineStatus {
  isTalking: boolean;
  isRadioActive: boolean;
  /** True while the global radio PTT key is held (forwarded to the radio iframe). */
  isRadioPttActive: boolean;
  voiceRange: VoiceRange;
  isSpeakerphone: boolean;
  radioFrequency: string;
  connectionState: 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'error' | 'disconnected';
  cycleVoiceRange: () => void;
  setRadioFrequency: (freq: string) => void;
}

export function useVoiceEngine({ appState, character, coords }: UseVoiceEngineProps): VoiceEngineStatus {
  const { language, t } = useTranslation();
  const [liveKitService] = useState(() => new LiveKitService());
  const serviceRef = useRef<LiveKitService>(liveKitService);
  const hotkeyManagerRef = useRef<HotkeyManager | null>(null);

  const [isTalking, setIsTalking] = useState(false);
  const [isRadioActive, setIsRadioActive] = useState(false);
  const [isRadioPttActive, setIsRadioPttActive] = useState(false);
  const [voiceRange, setVoiceRange] = useState<VoiceRange>(15);
  const [isSpeakerphone, setIsSpeakerphone] = useState(false);
  const [radioFrequency, setRadioFrequencyState] = useState('911.0');
  const [connectionState, setConnectionState] = useState<
    'idle' | 'connecting' | 'connected' | 'reconnecting' | 'error' | 'disconnected'
  >('idle');

  const languageRef = useRef(language);
  useEffect(() => {
    languageRef.current = language;
  }, [language]);
  const initialRangeRef = useRef(voiceRange);
  const initialFrequencyRef = useRef(radioFrequency);

  // Connect to LiveKit when entering IN_GAME
  useEffect(() => {
    if (appState !== 'IN_GAME') {
      if (serviceRef.current?.isConnected()) {
        serviceRef.current.disconnect();
      }
      setConnectionState((prev) => (prev !== 'idle' ? 'idle' : prev));
      return;
    }

    const service = serviceRef.current;
    if (!service) return;

    let isCancelled = false;

    service.setConnectionCallback((state) => {
      if (isCancelled) return;
      if (state === 'connected') setConnectionState('connected');
      else if (state === 'connecting') setConnectionState('connecting');
      else if (state === 'reconnecting') setConnectionState('reconnecting');
      else if (state === 'disconnected') setConnectionState('disconnected');
      else if (state === 'error') setConnectionState('error');
    });

    const initVoice = async () => {
      try {
        setConnectionState('connecting');

        // Request token from backend (or fallback to local / hosted URL)
        let token = '';
        let url = DEFAULT_LIVEKIT_URL;
        const citizenId = String(character.citizenId || '').trim();
        if (!citizenId) {
          if (!isCancelled) setConnectionState('idle');
          return;
        }
        const identity = `citizen-${citizenId}`;
        const name = character.name || 'Citizen';

        try {
          const res = await fetch('/api/voice/token', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-nightos-client': 'desktop',
              'x-nightos-citizen': String(citizenId),
            },
            body: JSON.stringify({
              identity,
              name,
              room: 'night-town-main',
            }),
          });
          if (res.ok) {
            const data = await res.json();
            token = data.token;
            if (data.url) url = data.url;
          }
        } catch {
          // If remote backend is still booting, log helpful diagnostic
          console.warn('[useVoiceEngine] Remote /api/voice/token unavailable, voice ready in standby.');
        }

        if (token && !isCancelled) {
          await service.connect({
            livekitUrl: url,
            token,
            participantIdentity: identity,
            participantName: name,
            initialRange: initialRangeRef.current,
            initialFrequency: initialFrequencyRef.current,
          });
        } else {
          // Keep audio engine primed locally for cues and hotkeys even if cloud token is pending
          await service.getAudioEngine().ensureAudioContext();
          if (!isCancelled) setConnectionState('idle');
        }
      } catch (err) {
        console.warn('[useVoiceEngine] LiveKit auto-connect:', err);
        if (!isCancelled) setConnectionState('error');
      }
    };

    void initVoice();

    // Setup HotkeyManager
    hotkeyManagerRef.current = new HotkeyManager(service, {
      onPTTChange: (active) => setIsTalking(active),
      onRadioChange: (active) => {
        setIsRadioActive(active);
        // Forwarded to the radio iframe by NightRadio. The iframe owns its own
        // LiveKit room; this flag never touches the proximity microphone.
        setIsRadioPttActive(active);
      },
      onRangeChange: (range) => {
        setVoiceRange(range);
        const labels: Record<VoiceRange, string> = {
          5: languageRef.current === 'ar' ? 'همس (5 أمتار)' : 'Whisper (5m)',
          15: languageRef.current === 'ar' ? 'عادي (15 متراً)' : 'Normal (15m)',
          35: languageRef.current === 'ar' ? 'صراخ (35 متراً)' : 'Shout (35m)',
        };
        toast.info(languageRef.current === 'ar' ? 'مدى الصوت' : 'Voice Range', {
          description: labels[range] || `${range}m`,
        });
      },
      onSpeakerphoneChange: (enabled) => setIsSpeakerphone(enabled),
    });

    hotkeyManagerRef.current.init();

    return () => {
      isCancelled = true;
      hotkeyManagerRef.current?.destroy();
      hotkeyManagerRef.current = null;
      setIsTalking(false);
      setIsRadioActive(false);
      setIsRadioPttActive(false);
      void service.disconnect();
    };
  }, [appState, character.citizenId, character.name]);

  // Keep player 2D coordinates synchronized in real-time
  useEffect(() => {
    if (appState === 'IN_GAME' && serviceRef.current) {
      serviceRef.current.updateCoordinates(coords.x, coords.z);
    }
  }, [appState, coords.x, coords.z]);

  const cycleVoiceRange = useCallback(() => {
    let next: VoiceRange = 15;
    if (voiceRange === 5) next = 15;
    else if (voiceRange === 15) next = 35;
    else next = 5;

    setVoiceRange(next);
    serviceRef.current?.setVoiceRange(next);

    const labels: Record<VoiceRange, string> = {
      5: t('ui.use_voice_engine.whisper_5m'),
      15: t('ui.use_voice_engine.normal_15m'),
      35: t('ui.use_voice_engine.shout_35m'),
    };
    toast.info(t('ui.use_voice_engine.voice_range'), {
      description: labels[next] || `${next}m`,
    });
  }, [t, voiceRange]);

  const setRadioFrequency = useCallback((freq: string) => {
    setRadioFrequencyState(freq);
    serviceRef.current?.setRadioFrequency(freq);
  }, []);

  return {
    isTalking,
    isRadioActive,
    isRadioPttActive,
    voiceRange,
    isSpeakerphone,
    radioFrequency,
    connectionState,
    cycleVoiceRange,
    setRadioFrequency,
  };
}
