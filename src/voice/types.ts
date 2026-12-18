/**
 * Voice Communication Engine - Types & Interfaces
 * Tailored for Night Town RP / NightOS (Roblox ER:LC)
 * 
 * Game Context & Coordinate System:
 * - 2D Map coordinate system: LocationX (horizontal) & LocationZ (vertical)
 *   on a 3121x3121 pixel map centered at (0, 0).
 * - LocationX: Positive = Right, Negative = Left.
 * - LocationZ: Positive = Down, Negative = Up.
 * - Elevation (Y coordinate) is NOT available in the API.
 * - PIXEL_TO_METER_SCALE = 0.56 converts ER:LC LocationX/Z units to meters.
 *   ER:LC maps one location unit to two Roblox studs, and one stud is 0.28 m:
 *   2 * 0.28 = 0.56 m per unit.
 */

export type AudioMode = 'SPATIAL_2D' | 'PHONE_CALL' | 'POLICE_RADIO';

export type VoiceRange = 5 | 15 | 35; // WHISPER = 5m, NORMAL = 15m, SHOUT = 35m

export const VOICE_RANGE_WHISPER: VoiceRange = 5;
export const VOICE_RANGE_NORMAL: VoiceRange = 15;
export const VOICE_RANGE_SHOUT: VoiceRange = 35;

/** Scale factor to convert ER:LC pixel coordinates into real-world meters */
export const PIXEL_TO_METER_SCALE = 0.56;

/** Speakerphone maximum audible distance for bystanders (in meters) */
export const SPEAKERPHONE_MAX_DISTANCE = 4.0;

/**
 * 20Hz Data packet published across unreliable/lossy WebRTC Data Channel
 */
export interface ParticipantVoiceData {
  x: number; // LocationX
  z: number; // LocationZ
  voiceRange: VoiceRange; // 5, 15, or 35
  audioMode: AudioMode; // 'SPATIAL_2D' | 'PHONE_CALL' | 'POLICE_RADIO'
  radioFrequency: string; // e.g. "911.0"
  isSpeakerphone: boolean; // Phone speakerphone mode
  activeCallPeerId?: string | null; // Target peer identity in 1-on-1 phone call
  isSpeaking?: boolean; // True when mic is actively transmitting
  timestamp?: number;
}

/**
 * Voice hotkey actions (radio PTT comes from the Rust keyboard hook, the rest from in-window keys)
 */
export type HotkeyAction =
  | 'ptt-down'
  | 'ptt-up'
  | 'radio-down'
  | 'radio-up'
  | 'toggle-voice-range'
  | 'toggle-speakerphone';

export interface HotkeyIPCEvent {
  action: HotkeyAction;
  timestamp: number;
}

/**
 * Web Audio API Node Mapping for each remote participant
 */
export interface AudioPipelineNodes {
  participantId: string;
  sourceNode: MediaStreamAudioSourceNode;

  // 1. Proximity Spatial Audio Branch (Equalpower 2D Panner)
  proximityPanner: PannerNode;
  proximityGain: GainNode;

  // 2. Telephone Call DSP Branch (Highpass 300Hz + Lowpass 3400Hz)
  phoneHighpass: BiquadFilterNode;
  phoneLowpass: BiquadFilterNode;
  phoneEarpieceGain: GainNode;
  phoneSpeakerPanner: PannerNode;
  phoneSpeakerGain: GainNode;

  // 3. Police Radio DSP Branch (Bandpass 1200Hz Q=3.0 + WaveShaper distortion)
  radioBandpass: BiquadFilterNode;
  radioDistortion: WaveShaperNode;
  radioGain: GainNode;

  // Master output gain for this participant -> AudioContext.destination
  masterGain: GainNode;

  // Dynamic state cache
  lastData?: ParticipantVoiceData;
  calculatedDistanceMeters?: number;
}

/**
 * LiveKit Engine Configuration
 */
export interface VoiceEngineConfig {
  livekitUrl: string;
  token: string;
  participantIdentity: string;
  participantName?: string;
  initialFrequency?: string;
  initialRange?: VoiceRange;
  autoConnect?: boolean;
}
