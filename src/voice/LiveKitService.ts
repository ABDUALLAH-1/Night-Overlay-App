import type {
  LocalAudioTrack,
  RemoteParticipant,
  RemoteTrack,
  RemoteTrackPublication,
  Room,
} from 'livekit-client';

import {
  type AudioMode,
  type VoiceRange,
  type ParticipantVoiceData,
  type VoiceEngineConfig,
} from './types';
import { AudioEngine } from './AudioEngine';

type LiveKitModule = typeof import('livekit-client');

// livekit-client is most of the bundle and only needed once voice connects,
// so it loads on the first connect instead of at startup.
let liveKitModule: Promise<LiveKitModule> | null = null;
const loadLiveKit = () => (liveKitModule ??= import('livekit-client'));

/**
 * Production-ready LiveKit communication service for Roblox ER:LC.
 * Handles room connectivity, audio track lifecycle, push-to-talk muting,
 * and high-frequency 20Hz lossy WebRTC data channel synchronization.
 */
export class LiveKitService {
  private room: Room | null = null;
  private localAudioTrack: LocalAudioTrack | null = null;
  private audioEngine: AudioEngine;
  private syncInterval: ReturnType<typeof setInterval> | null = null;

  private textEncoder = new TextEncoder();
  private textDecoder = new TextDecoder();

  private isPushToTalkActive = false;
  private isConnecting = false;

  private localData: ParticipantVoiceData = {
    x: 0,
    z: 0,
    voiceRange: 15,
    audioMode: 'SPATIAL_2D',
    radioFrequency: '911.0',
    isSpeakerphone: false,
    activeCallPeerId: null,
    isSpeaking: false,
  };

  // Status callbacks
  private onConnectionStateChange?: (state: string) => void;
  private onDataReceivedCallback?: (participantId: string, data: ParticipantVoiceData) => void;

  constructor(audioEngine?: AudioEngine) {
    this.audioEngine = audioEngine || new AudioEngine();
  }

  public getAudioEngine(): AudioEngine {
    return this.audioEngine;
  }

  public getLocalData(): ParticipantVoiceData {
    return { ...this.localData };
  }

  public isConnected(): boolean {
    return this.room?.state === 'connected';
  }

  /**
   * Set callback for connection status changes
   */
  public setConnectionCallback(cb: (state: string) => void): void {
    this.onConnectionStateChange = cb;
  }

  /**
   * Set callback for remote data packets
   */
  public setDataReceivedCallback(
    cb: (participantId: string, data: ParticipantVoiceData) => void
  ): void {
    this.onDataReceivedCallback = cb;
  }

  /**
   * Connect to the LiveKit server with given configuration
   */
  public async connect(config: VoiceEngineConfig): Promise<void> {
    if (this.room && this.room.state === 'connected') {
      console.warn('[LiveKitService] Room is already connected.');
      return;
    }

    if (this.isConnecting) {
      console.warn('[LiveKitService] Connection attempt already in progress.');
      return;
    }

    this.isConnecting = true;
    this.onConnectionStateChange?.('connecting');

    try {
      // Ensure AudioContext is ready on connect attempt
      await this.audioEngine.ensureAudioContext();
      const lk = await loadLiveKit();

      if (config.initialFrequency) {
        this.localData.radioFrequency = config.initialFrequency;
      }
      if (config.initialRange) {
        this.localData.voiceRange = config.initialRange;
      }

      this.room = new lk.Room({
        adaptiveStream: true,
        dynacast: true,
        audioCaptureDefaults: {
          autoGainControl: true,
          echoCancellation: true,
          noiseSuppression: true,
        },
        publishDefaults: {
          simulcast: false,
          dtx: true,
        },
      });

      this.setupRoomListeners(this.room, lk);

      await this.room.connect(config.livekitUrl, config.token, {
        autoSubscribe: true,
      });

      const localIdentity = this.room.localParticipant.identity;
      this.audioEngine.setLocalIdentity(localIdentity);

      // Create and publish local microphone audio track (muted by default for PTT)
      await this.initializeLocalMicrophone();

      // Start the 20Hz data broadcast loop (50ms interval)
      this.start20HzSyncLoop();

      this.isConnecting = false;
      this.onConnectionStateChange?.('connected');
      console.log(`✓ [LiveKitService] Connected as ${localIdentity}`);
    } catch (err) {
      this.isConnecting = false;
      this.onConnectionStateChange?.('error');
      console.error('[LiveKitService] Failed to connect to LiveKit room:', err);
      // A half-open room with no published microphone looks "connected" to the
      // rest of the app but transmits nothing. Tear it down so the next retry
      // starts from a clean state.
      await this.cleanupRoom();
      throw err;
    }
  }

  /**
   * Release the room, local track and sync loop without touching the shared
   * AudioContext (disconnect() does that as part of a full teardown).
   */
  private async cleanupRoom(): Promise<void> {
    this.stop20HzSyncLoop();

    if (this.localAudioTrack) {
      try {
        this.localAudioTrack.stop();
      } catch {
        // Already stopped.
      }
      this.localAudioTrack = null;
    }

    if (this.room) {
      try {
        await this.room.disconnect();
      } catch {
        // The room may already be closed after a failed handshake.
      }
      this.room = null;
    }

    this.isPushToTalkActive = false;
  }

  /**
   * Configure Room Event Handlers
   */
  private setupRoomListeners(room: Room, { RoomEvent, Track }: LiveKitModule): void {
    room.on(
      RoomEvent.TrackSubscribed,
      (track: RemoteTrack, _publication: RemoteTrackPublication, participant: RemoteParticipant) => {
        if (track.kind === Track.Kind.Audio && track.mediaStreamTrack) {
          console.log(`[LiveKitService] Subscribed to audio track from ${participant.identity}`);
          this.audioEngine.attachParticipantTrack(participant.identity, track.mediaStreamTrack);
        }
      }
    );

    room.on(
      RoomEvent.TrackUnsubscribed,
      (track: RemoteTrack, _publication: RemoteTrackPublication, participant: RemoteParticipant) => {
        if (track.kind === Track.Kind.Audio) {
          console.log(`[LiveKitService] Unsubscribed from audio track of ${participant.identity}`);
          this.audioEngine.detachParticipantTrack(participant.identity);
        }
      }
    );

    room.on(RoomEvent.ParticipantDisconnected, (participant: RemoteParticipant) => {
      console.log(`[LiveKitService] Participant disconnected: ${participant.identity}`);
      this.audioEngine.detachParticipantTrack(participant.identity);
    });

    room.on(
      RoomEvent.DataReceived,
      (payload: Uint8Array, participant?: RemoteParticipant, _kind?: unknown, topic?: string) => {
        // The server says a call changed; the phone asks what happened.
        if (topic === 'phone') return void window.dispatchEvent(new CustomEvent('night:phone-signal'));
        // EMS marked this character treated; the death screen asks the server.
        if (topic === 'ems') return void window.dispatchEvent(new CustomEvent('night:ems-signal'));
        if (!participant) return;
        try {
          const str = this.textDecoder.decode(payload);
          const data: ParticipantVoiceData = JSON.parse(str);
          this.audioEngine.updateParticipantVoiceData(participant.identity, data);
          this.onDataReceivedCallback?.(participant.identity, data);
        } catch (err) {
          console.warn(`[LiveKitService] Could not parse packet from ${participant.identity}:`, err);
        }
      }
    );

    room.on(RoomEvent.Reconnecting, () => {
      console.warn('[LiveKitService] Reconnecting to room...');
      this.onConnectionStateChange?.('reconnecting');
    });

    room.on(RoomEvent.Reconnected, () => {
      console.log('✓ [LiveKitService] Reconnected to room.');
      this.onConnectionStateChange?.('connected');
    });

    room.on(RoomEvent.Disconnected, () => {
      console.log('[LiveKitService] Disconnected from room.');
      this.stop20HzSyncLoop();
      this.onConnectionStateChange?.('disconnected');
    });
  }

  /**
   * Initialize local microphone track, muted by default for Push-To-Talk
   */
  private async initializeLocalMicrophone(): Promise<void> {
    if (!this.room) throw new Error('Room is not connected');
    const { createLocalAudioTrack, Track } = await loadLiveKit();

    // Deliberately not swallowed: without a microphone the participant would
    // appear connected while being unable to speak. Let connect() fail and
    // surface the real error to the HUD instead.
    this.localAudioTrack = await createLocalAudioTrack({
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    });

    // Mute track initially for Push-To-Talk
    await this.localAudioTrack.mute();

    await this.room.localParticipant.publishTrack(this.localAudioTrack, {
      name: 'voice',
      source: Track.Source.Microphone,
    });
    console.log('✓ [LiveKitService] Published local mic track (PTT armed, muted).');
  }

  /**
   * Push-to-Talk activation
   */
  public async setPushToTalk(active: boolean): Promise<void> {
    this.isPushToTalkActive = active;
    this.localData.isSpeaking = active;

    // A phone call keeps the microphone open: releasing the proximity PTT key
    // must not cut the call audio. Only a real hang-up (setAudioMode back to
    // SPATIAL_2D + setPushToTalk(false)) closes it again.
    const keepOpen = active || this.localData.audioMode === 'PHONE_CALL';

    if (this.localAudioTrack) {
      try {
        if (keepOpen) {
          await this.localAudioTrack.unmute();
        } else {
          await this.localAudioTrack.mute();
        }
      } catch (err) {
        console.warn('[LiveKitService] Could not change microphone state:', err);
      }
    }

    // Immediately broadcast updated transmission state without waiting for next 50ms tick
    this.broadcastStateNow();
  }

  public isPTTActive(): boolean {
    return this.isPushToTalkActive;
  }

  /**
   * 20Hz (every 50ms) high-frequency position & mode broadcast
   * Uses unreliable/lossy WebRTC data channel for lowest transmission latency.
   */
  private start20HzSyncLoop(): void {
    this.stop20HzSyncLoop();

    this.syncInterval = setInterval(() => {
      this.broadcastStateNow();
    }, 50); // 20 times per second
  }

  private stop20HzSyncLoop(): void {
    if (this.syncInterval) {
      clearInterval(this.syncInterval);
      this.syncInterval = null;
    }
  }

  /**
   * Broadcast local state over unreliable data channel
   */
  public broadcastStateNow(): void {
    if (!this.room || this.room.state !== 'connected' || !this.room.localParticipant) {
      return;
    }

    try {
      const packet: ParticipantVoiceData = {
        ...this.localData,
        timestamp: Date.now(),
      };
      const json = JSON.stringify(packet);
      const data = this.textEncoder.encode(json);

      // Unreliable (lossy) delivery prevents head-of-line blocking for 20Hz spatial packets
      this.room.localParticipant.publishData(data, {
        reliable: false,
      });
    } catch {
      // Ignored for high-frequency lossy updates
    }
  }

  // ────────────────────────────────────────────────────────────────────────────
  // STATE MUTATORS
  // ────────────────────────────────────────────────────────────────────────────

  /**
   * Update local 2D ER:LC coordinates from game API / poll
   */
  public updateCoordinates(x: number, z: number): void {
    if (this.localData.x === x && this.localData.z === z) return;
    this.localData.x = x;
    this.localData.z = z;
    this.audioEngine.updateLocalState({ x, z });
  }

  /**
   * Set voice range: WHISPER (5m), NORMAL (15m), SHOUT (35m)
   */
  public setVoiceRange(range: VoiceRange): void {
    this.localData.voiceRange = range;
    this.audioEngine.updateLocalState({ voiceRange: range });
    this.broadcastStateNow();
  }

  /**
   * Cycle voice range through 5m -> 15m -> 35m -> 5m
   */
  public cycleVoiceRange(): VoiceRange {
    let next: VoiceRange;
    if (this.localData.voiceRange === 5) next = 15;
    else if (this.localData.voiceRange === 15) next = 35;
    else next = 5;

    this.setVoiceRange(next);
    return next;
  }

  /**
   * Set audio mode: SPATIAL_2D | PHONE_CALL | POLICE_RADIO
   */
  public setAudioMode(mode: AudioMode): void {
    this.localData.audioMode = mode;
    this.audioEngine.updateLocalState({ audioMode: mode });

    // Entering a call opens the microphone; leaving it returns to PTT gating.
    if (this.localAudioTrack) {
      const shouldOpen = mode === 'PHONE_CALL' || this.isPushToTalkActive;
      const action = shouldOpen ? this.localAudioTrack.unmute() : this.localAudioTrack.mute();
      action.catch((err) => console.warn('[LiveKitService] Could not apply audio mode:', err));
    }

    this.broadcastStateNow();
  }

  /**
   * Set tactical police radio frequency (e.g. "911.0", "TAC-1")
   */
  public setRadioFrequency(frequency: string): void {
    this.localData.radioFrequency = frequency;
    this.audioEngine.updateLocalState({ radioFrequency: frequency });
    this.broadcastStateNow();
  }

  /**
   * Toggle phone speakerphone mode (allows bystanders within 4m to hear)
   */
  public setSpeakerphone(enabled: boolean): void {
    this.localData.isSpeakerphone = enabled;
    this.audioEngine.updateLocalState({ isSpeakerphone: enabled });
    this.broadcastStateNow();
  }

  /**
   * Toggle current speakerphone setting
   */
  public toggleSpeakerphone(): boolean {
    const next = !this.localData.isSpeakerphone;
    this.setSpeakerphone(next);
    return next;
  }

  /**
   * Set active peer in 1-on-1 phone call
   */
  public setActiveCallPeerId(peerId: string | null): void {
    this.localData.activeCallPeerId = peerId;
    this.audioEngine.updateLocalState({ activeCallPeerId: peerId });
    this.broadcastStateNow();
  }

  /**
   * Disconnect from room and release tracks and resources
   */
  public async disconnect(): Promise<void> {
    await this.cleanupRoom();
    this.isConnecting = false;
    this.localData.isSpeaking = false;
    this.localData.activeCallPeerId = null;

    this.audioEngine.dispose();
    this.onConnectionStateChange?.('disconnected');
    console.log('[LiveKitService] Disconnected and disposed.');
  }
}
