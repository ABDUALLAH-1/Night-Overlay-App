import {
  type ParticipantVoiceData,
  type AudioPipelineNodes,
  PIXEL_TO_METER_SCALE,
  SPEAKERPHONE_MAX_DISTANCE,
} from './types';

/**
 * Generates an asymmetric wave shaping curve for gentle walkie-talkie / radio crunch.
 * Creates saturation and mild odd-harmonic distortion characteristic of VHF FM transceivers.
 */
function makeDistortionCurve(amount = 8, samples = 44100): Float32Array<ArrayBuffer> {
  const buffer = new ArrayBuffer(samples * 4);
  const curve = new Float32Array(buffer);
  const deg = Math.PI / 180;
  for (let i = 0; i < samples; ++i) {
    const x = (i * 2) / samples - 1;
    curve[i] = ((3 + amount) * x * 20 * deg) / (Math.PI + amount * Math.abs(x));
  }
  return curve;
}

/**
 * Complete Web Audio API manager tailored for ER:LC 2D coordinates.
 * Handles 2D equalpower spatial panning, telephone bandpass, radio crunch,
 * dual-routing proximity leakage, speakerphone spatial emission, and procedural audio cues.
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private pipelines: Map<string, AudioPipelineNodes> = new Map();
  private remoteParticipantsData: Map<string, ParticipantVoiceData> = new Map();
  private localIdentity = '';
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

  // Cached audio buffers for cues (if loaded from files)
  private soundBuffers: Map<string, AudioBuffer> = new Map();
  private distortionCurve: Float32Array<ArrayBuffer>;

  constructor() {
    this.distortionCurve = makeDistortionCurve(8);
  }

  /**
   * Autoplay policy helper: ensures an AudioContext is created and running.
   * Can be safely called before any playback or when PTT is pressed.
   */
  public async ensureAudioContext(): Promise<AudioContext> {
    if (!this.ctx || this.ctx.state === 'closed') {
      const AudioCtxClass = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtxClass();
    }
    if (this.ctx.state === 'suspended') {
      try {
        await this.ctx.resume();
      } catch (err) {
        console.warn('[AudioEngine] Autoplay resume awaiting user gesture:', err);
      }
    }
    return this.ctx;
  }

  public getAudioContext(): AudioContext | null {
    return this.ctx;
  }

  /**
   * Set local participant identity used to check 1-on-1 call target matching
   */
  public setLocalIdentity(identity: string): void {
    this.localIdentity = identity;
    this.recalculateAllPipelines();
  }

  /**
   * Update local participant's ER:LC coordinates and states
   */
  public updateLocalState(data: Partial<ParticipantVoiceData>): void {
    Object.assign(this.localData, data);
    this.recalculateAllPipelines();
  }

  /**
   * Euclidean 2D distance converted to meters using ER:LC scale (0.28m per pixel unit).
   */
  public calculateDistanceMeters(x1: number, z1: number, x2: number, z2: number): number {
    const dx = x2 - x1;
    const dz = z2 - z1;
    return Math.sqrt(dx * dx + dz * dz) * PIXEL_TO_METER_SCALE;
  }

  /**
   * Attach and configure the DSP pipeline for a remote participant's WebRTC audio track.
   */
  public async attachParticipantTrack(
    participantId: string,
    track: MediaStreamTrack
  ): Promise<void> {
    const ctx = await this.ensureAudioContext();

    // Clean up any existing pipeline for this participant
    this.detachParticipantTrack(participantId);

    const stream = new MediaStream([track]);
    const sourceNode = ctx.createMediaStreamSource(stream);

    // ─── 1. Master Output for Participant ──────────────────────────────────
    const masterGain = ctx.createGain();
    masterGain.gain.setValueAtTime(1.0, ctx.currentTime);
    masterGain.connect(ctx.destination);

    // ─── 2. Proximity Spatial Audio Branch ─────────────────────────────────
    // Equalpower panning ensures centered stereo without artificial side bias.
    // Positioned directly facing listener at (0, 0, -distanceMeters).
    const proximityPanner = ctx.createPanner();
    proximityPanner.panningModel = 'equalpower';
    proximityPanner.distanceModel = 'linear';
    proximityPanner.refDistance = 1;
    proximityPanner.maxDistance = 15;
    proximityPanner.rolloffFactor = 1;
    proximityPanner.positionX.setValueAtTime(0, ctx.currentTime);
    proximityPanner.positionY.setValueAtTime(0, ctx.currentTime);
    proximityPanner.positionZ.setValueAtTime(-1000, ctx.currentTime);

    const proximityGain = ctx.createGain();
    proximityGain.gain.setValueAtTime(0, ctx.currentTime);

    sourceNode.connect(proximityPanner);
    proximityPanner.connect(proximityGain);
    proximityGain.connect(masterGain);

    // ─── 3. Telephone Call DSP Branch ──────────────────────────────────────
    // Bandpass: 300 Hz Highpass + 3400 Hz Lowpass
    const phoneHighpass = ctx.createBiquadFilter();
    phoneHighpass.type = 'highpass';
    phoneHighpass.frequency.setValueAtTime(300, ctx.currentTime);
    phoneHighpass.Q.setValueAtTime(0.707, ctx.currentTime);

    const phoneLowpass = ctx.createBiquadFilter();
    phoneLowpass.type = 'lowpass';
    phoneLowpass.frequency.setValueAtTime(3400, ctx.currentTime);
    phoneLowpass.Q.setValueAtTime(0.707, ctx.currentTime);

    sourceNode.connect(phoneHighpass);
    phoneHighpass.connect(phoneLowpass);

    // 3a. Private Earpiece Output (Direct to local headset)
    const phoneEarpieceGain = ctx.createGain();
    phoneEarpieceGain.gain.setValueAtTime(0, ctx.currentTime);
    phoneLowpass.connect(phoneEarpieceGain);
    phoneEarpieceGain.connect(masterGain);

    // 3b. Speakerphone Spatial Emitter (Audible to bystanders within 4m of receiver)
    const phoneSpeakerPanner = ctx.createPanner();
    phoneSpeakerPanner.panningModel = 'equalpower';
    phoneSpeakerPanner.distanceModel = 'linear';
    phoneSpeakerPanner.refDistance = 0.5;
    phoneSpeakerPanner.maxDistance = SPEAKERPHONE_MAX_DISTANCE; // 4.0 meters
    phoneSpeakerPanner.rolloffFactor = 1;
    phoneSpeakerPanner.positionX.setValueAtTime(0, ctx.currentTime);
    phoneSpeakerPanner.positionY.setValueAtTime(0, ctx.currentTime);
    phoneSpeakerPanner.positionZ.setValueAtTime(-1000, ctx.currentTime);

    const phoneSpeakerGain = ctx.createGain();
    phoneSpeakerGain.gain.setValueAtTime(0, ctx.currentTime);

    phoneLowpass.connect(phoneSpeakerPanner);
    phoneSpeakerPanner.connect(phoneSpeakerGain);
    phoneSpeakerGain.connect(masterGain);

    // ─── 4. Police Radio DSP Branch ────────────────────────────────────────
    // 1200 Hz Bandpass with Q=3.0 + gentle WaveShaper distortion for walkie-talkie crunch
    const radioBandpass = ctx.createBiquadFilter();
    radioBandpass.type = 'bandpass';
    radioBandpass.frequency.setValueAtTime(1200, ctx.currentTime);
    radioBandpass.Q.setValueAtTime(3.0, ctx.currentTime);

    const radioDistortion = ctx.createWaveShaper();
    radioDistortion.curve = this.distortionCurve;
    radioDistortion.oversample = '2x';

    const radioGain = ctx.createGain();
    radioGain.gain.setValueAtTime(0, ctx.currentTime);

    sourceNode.connect(radioBandpass);
    radioBandpass.connect(radioDistortion);
    radioDistortion.connect(radioGain);
    radioGain.connect(masterGain);

    const pipeline: AudioPipelineNodes = {
      participantId,
      sourceNode,
      proximityPanner,
      proximityGain,
      phoneHighpass,
      phoneLowpass,
      phoneEarpieceGain,
      phoneSpeakerPanner,
      phoneSpeakerGain,
      radioBandpass,
      radioDistortion,
      radioGain,
      masterGain,
    };

    this.pipelines.set(participantId, pipeline);

    // Apply immediate routing if data exists
    this.updateParticipantAudioRouting(participantId);
  }

  /**
   * Cleanly disconnect and release all audio nodes for a participant.
   */
  public detachParticipantTrack(participantId: string): void {
    const pipeline = this.pipelines.get(participantId);
    if (!pipeline) return;

    try {
      pipeline.sourceNode.disconnect();
      pipeline.proximityPanner.disconnect();
      pipeline.proximityGain.disconnect();
      pipeline.phoneHighpass.disconnect();
      pipeline.phoneLowpass.disconnect();
      pipeline.phoneEarpieceGain.disconnect();
      pipeline.phoneSpeakerPanner.disconnect();
      pipeline.phoneSpeakerGain.disconnect();
      pipeline.radioBandpass.disconnect();
      pipeline.radioDistortion.disconnect();
      pipeline.radioGain.disconnect();
      pipeline.masterGain.disconnect();
    } catch (err) {
      console.warn(`[AudioEngine] Error detaching participant ${participantId}:`, err);
    }

    this.pipelines.delete(participantId);
    this.remoteParticipantsData.delete(participantId);
  }

  /**
   * Called when a remote participant's 20Hz data packet is received.
   */
  public updateParticipantVoiceData(participantId: string, data: ParticipantVoiceData): void {
    this.remoteParticipantsData.set(participantId, data);
    this.updateParticipantAudioRouting(participantId);
  }

  /**
   * Dynamic Audio Routing & Spatial Calculation Engine.
   * Modulates gains and panner nodes based on:
   * 1. 2D Euclidean Distance & Voice Range (Whisper 5m, Normal 15m, Shout 35m)
   * 2. Phone Call Dual-Routing (Earpiece vs Speakerphone spatial emission)
   * 3. Police Radio Channel Frequency Matching & Crunch DSP
   * 4. Proximity Leakage during calls and radio transmissions
   */
  public updateParticipantAudioRouting(participantId: string): void {
    if (!this.ctx) return;
    const pipeline = this.pipelines.get(participantId);
    const remote = this.remoteParticipantsData.get(participantId);
    if (!pipeline || !remote) return;

    const ctx = this.ctx;
    const now = ctx.currentTime;
    const rampTime = 0.04; // Smooth 40ms parameter ramp prevents audio pops/clicks

    pipeline.lastData = remote;

    // Calculate 2D distance in meters
    const distMeters = this.calculateDistanceMeters(
      this.localData.x,
      this.localData.z,
      remote.x,
      remote.z
    );
    pipeline.calculatedDistanceMeters = distMeters;

    // ──────────────────────────────────────────────────────────────────────────
    // 1. PROXIMITY SPATIAL AUDIO & PROXIMITY LEAKAGE
    // Local voice MUST simultaneously broadcast over 2D proximity spatial audio
    // when in a phone call or on the police radio.
    // ──────────────────────────────────────────────────────────────────────────
    const voiceRange = remote.voiceRange || 15;
    pipeline.proximityPanner.maxDistance = voiceRange;
    pipeline.proximityPanner.positionZ.setTargetAtTime(-distMeters, now, rampTime);

    let proximityActive = false;
    // Proximity applies in SPATIAL_2D, and as proximity leakage during phone calls or radio
    if (
      remote.audioMode === 'SPATIAL_2D' ||
      remote.audioMode === 'PHONE_CALL' ||
      remote.audioMode === 'POLICE_RADIO'
    ) {
      proximityActive = true;
    }

    if (proximityActive && distMeters <= voiceRange) {
      // Linear attenuation: smoothly drops to 0 at max distance
      const proximityVolume = Math.max(0, 1.0 - distMeters / voiceRange);
      pipeline.proximityGain.gain.setTargetAtTime(proximityVolume, now, rampTime);
    } else {
      pipeline.proximityGain.gain.setTargetAtTime(0, now, rampTime);
    }

    // ──────────────────────────────────────────────────────────────────────────
    // 2. PHONE CALL LOGIC (DUAL-ROUTING & SPEAKERPHONE)
    // ──────────────────────────────────────────────────────────────────────────
    const isCallWithMe =
      remote.audioMode === 'PHONE_CALL' && remote.activeCallPeerId === this.localIdentity;

    if (isCallWithMe) {
      // Private Earpiece: played at fixed 100% volume in local player's headset
      pipeline.phoneEarpieceGain.gain.setTargetAtTime(1.0, now, rampTime);
    } else {
      pipeline.phoneEarpieceGain.gain.setTargetAtTime(0, now, rampTime);
    }

    // Speakerphone Mode:
    // If the receiving peer has speakerphone active, the caller's filtered voice
    // is emitted from the receiver's coordinates (max 4.0 meters).
    let speakerphoneGain = 0;
    if (remote.audioMode === 'PHONE_CALL') {
      const receivingPeerId = remote.activeCallPeerId;
      if (receivingPeerId) {
        let receiverCoords: { x: number; z: number } | null = null;
        let isReceiverSpeakerphoneOn = false;

        if (receivingPeerId === this.localIdentity) {
          receiverCoords = { x: this.localData.x, z: this.localData.z };
          isReceiverSpeakerphoneOn = Boolean(this.localData.isSpeakerphone);
        } else {
          const peerData = this.remoteParticipantsData.get(receivingPeerId);
          if (peerData) {
            receiverCoords = { x: peerData.x, z: peerData.z };
            isReceiverSpeakerphoneOn = Boolean(peerData.isSpeakerphone);
          }
        }

        if (isReceiverSpeakerphoneOn && receiverCoords) {
          const distToReceiver = this.calculateDistanceMeters(
            this.localData.x,
            this.localData.z,
            receiverCoords.x,
            receiverCoords.z
          );

          if (distToReceiver <= SPEAKERPHONE_MAX_DISTANCE) {
            pipeline.phoneSpeakerPanner.positionZ.setTargetAtTime(-distToReceiver, now, rampTime);
            speakerphoneGain = Math.max(0, 1.0 - distToReceiver / SPEAKERPHONE_MAX_DISTANCE);
          }
        }
      }
    }
    pipeline.phoneSpeakerGain.gain.setTargetAtTime(speakerphoneGain, now, rampTime);

    // ──────────────────────────────────────────────────────────────────────────
    // 3. POLICE RADIO / WALKIE-TALKIE ROUTING
    // Transmits ONLY to participants on matching radioFrequency.
    // ──────────────────────────────────────────────────────────────────────────
    const isRadioTransmit = remote.audioMode === 'POLICE_RADIO';
    const hasMatchingFrequency =
      Boolean(this.localData.radioFrequency) &&
      Boolean(remote.radioFrequency) &&
      this.localData.radioFrequency === remote.radioFrequency;

    if (isRadioTransmit && hasMatchingFrequency) {
      pipeline.radioGain.gain.setTargetAtTime(1.0, now, rampTime);
    } else {
      pipeline.radioGain.gain.setTargetAtTime(0, now, rampTime);
    }
  }

  /**
   * Recalculates all active participant pipelines (e.g. after local position/state change)
   */
  public recalculateAllPipelines(): void {
    for (const participantId of this.pipelines.keys()) {
      this.updateParticipantAudioRouting(participantId);
    }
  }

  // ────────────────────────────────────────────────────────────────────────────
  // AUDIO CUES & SOUND EFFECTS
  // ────────────────────────────────────────────────────────────────────────────

  /**
   * Trigger local audio cues: radio_start.mp3 on key down, radio_stop.mp3 on key up.
   * Includes procedural Web Audio fallbacks if local sound files are unavailable.
   */
  public async playRadioCue(type: 'start' | 'stop'): Promise<void> {
    const ctx = await this.ensureAudioContext();

    const fileName = type === 'start' ? 'radio_start.mp3' : 'radio_stop.mp3';
    const cachedBuffer = this.soundBuffers.get(fileName);

    if (cachedBuffer) {
      this.playBuffer(cachedBuffer);
      return;
    }

    // Attempt to load from relative or standard sound path
    try {
      const response = await fetch(`./sounds/${fileName}`);
      if (response.ok) {
        const arrayBuffer = await response.arrayBuffer();
        const decoded = await ctx.decodeAudioData(arrayBuffer);
        this.soundBuffers.set(fileName, decoded);
        this.playBuffer(decoded);
        return;
      }
    } catch {
      // Fallback cleanly to procedural synthesis
    }

    // Procedural synthesis fallback ensures 100% reliability
    if (type === 'start') {
      this.synthesizeRadioChirp(ctx);
    } else {
      this.synthesizeRadioSquelch(ctx);
    }
  }

  private playBuffer(buffer: AudioBuffer): void {
    if (!this.ctx) return;
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(this.ctx.destination);
    source.start();
  }

  /**
   * Procedural radio mic activation chirp: dual-tone sweep (880Hz -> 1320Hz)
   */
  private synthesizeRadioChirp(ctx: AudioContext): void {
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, now);
    osc.frequency.exponentialRampToValueAtTime(1320, now + 0.04);

    gain.gain.setValueAtTime(0.18, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(now);
    osc.stop(now + 0.055);
  }

  /**
   * Procedural radio mic release squelch: filtered noise burst with fast decay
   */
  private synthesizeRadioSquelch(ctx: AudioContext): void {
    const now = ctx.currentTime;
    const bufferSize = ctx.sampleRate * 0.08; // 80ms squelch tail
    const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const output = noiseBuffer.getChannelData(0);

    for (let i = 0; i < bufferSize; i++) {
      output[i] = Math.random() * 2 - 1;
    }

    const whiteNoise = ctx.createBufferSource();
    whiteNoise.buffer = noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(2200, now);
    filter.Q.setValueAtTime(2.5, now);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.12, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);

    whiteNoise.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);

    whiteNoise.start(now);
    whiteNoise.stop(now + 0.085);
  }

  /**
   * Complete cleanup and disposal of AudioEngine resources
   */
  public dispose(): void {
    for (const participantId of Array.from(this.pipelines.keys())) {
      this.detachParticipantTrack(participantId);
    }
    if (this.ctx && this.ctx.state !== 'closed') {
      this.ctx.close().catch(() => {});
    }
    this.ctx = null;
  }
}
