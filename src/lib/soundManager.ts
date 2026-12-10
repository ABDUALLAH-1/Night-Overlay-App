/**
 * NightOS Centralized Sound & Audio Engine
 * Provides preloaded, low-latency, volume-normalized UI and mechanical sound effects
 * with safe catch handlers to prevent unhandled browser autoplay rejections.
 */

class SoundManager {
  private cache: Map<string, HTMLAudioElement> = new Map();
  private masterVolume: number = 0.5;
  private audioCtx: AudioContext | null = null;

  constructor() {
    if (typeof window !== 'undefined') {
      // Pre-warm commonly used audio instances
      this.getAudio('./atm/assets/sounds/click.ogg');
      this.getAudio('./atm/assets/sounds/money.ogg');
      this.getAudio('./atm/assets/sounds/error.ogg');
      this.getAudio('./atm/assets/okok/correct.mp3');
    }
  }

  private getAudioContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    try {
      if (!this.audioCtx) {
        const AudioCtxClass =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (AudioCtxClass) {
          this.audioCtx = new AudioCtxClass();
        }
      }
      if (this.audioCtx && this.audioCtx.state === 'suspended') {
        this.audioCtx.resume().catch(() => {});
      }
      return this.audioCtx;
    } catch {
      return null;
    }
  }

  private getAudio(path: string): HTMLAudioElement {
    let audio = this.cache.get(path);
    if (!audio) {
      audio = new Audio(path);
      audio.preload = 'auto';
      this.cache.set(path, audio);
    }
    return audio;
  }

  public play(path: string, volumeScale: number = 1.0) {
    if (typeof window === 'undefined') return;
    try {
      // Create clone or reset time to allow rapid overlapping plays
      const base = this.getAudio(path);
      const audio = base.cloneNode() as HTMLAudioElement;
      audio.volume = Math.max(0, Math.min(1, this.masterVolume * volumeScale));
      audio.play().catch(() => {
        // Suppress browser autoplay restrictions cleanly
      });
    } catch {
      // Fail silently without interrupting UI thread
    }
  }

  // Predefined UI Sound Actions
  public click() {
    this.play('./atm/assets/sounds/click.ogg', 0.4);
  }

  public cash() {
    this.play('./atm/assets/sounds/money.ogg', 0.6);
  }

  public error() {
    this.play('./atm/assets/sounds/error.ogg', 0.5);
  }

  public success() {
    this.play('./atm/assets/okok/correct.mp3', 0.5);
  }

  public popup() {
    this.play('./atm/assets/okok/popup.mp3', 0.4);
  }

  public insert() {
    this.play('./atm/assets/sounds/insert.ogg', 0.5);
  }

  public button() {
    this.play('./phone/sounds/button.mp3', 0.3);
  }

  // ─── Tactical Synthesized Radio & Emergency Alert Tones ─────────────

  /**
   * High-priority alternating dual-tone officer panic siren (880Hz / 1200Hz warble for 3s).
   */
  public panic(durationMs: number = 3000) {
    const ctx = this.getAudioContext();
    if (!ctx) return;

    try {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = 'sawtooth';
      gain.gain.setValueAtTime(0.01, now);
      gain.gain.linearRampToValueAtTime(0.35 * this.masterVolume, now + 0.05);

      // Alternating hi-lo alarm modulation
      const cycles = Math.floor(durationMs / 140);
      for (let i = 0; i < cycles; i++) {
        const t = now + i * 0.14;
        osc.frequency.setValueAtTime(i % 2 === 0 ? 880 : 1200, t);
      }

      const end = now + durationMs / 1000;
      gain.gain.setValueAtTime(0.35 * this.masterVolume, end - 0.08);
      gain.gain.linearRampToValueAtTime(0.001, end);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(now);
      osc.stop(end);
    } catch {
      // AudioContext protection
    }
  }

  /**
   * Signal 100 radio hold warning — 3 rapid staccato alert bursts (980Hz).
   */
  public signal100() {
    const ctx = this.getAudioContext();
    if (!ctx) return;

    try {
      const now = ctx.currentTime;
      for (let i = 0; i < 3; i++) {
        const start = now + i * 0.18;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();

        osc.type = 'sine';
        osc.frequency.setValueAtTime(980, start);

        gain.gain.setValueAtTime(0.001, start);
        gain.gain.linearRampToValueAtTime(0.4 * this.masterVolume, start + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, start + 0.12);

        osc.connect(gain);
        gain.connect(ctx.destination);

        osc.start(start);
        osc.stop(start + 0.13);
      }
    } catch {
      // AudioContext protection
    }
  }

  /**
   * Dispatch Priority Tone — Motorola-style dual-frequency alert beep (880Hz + 1760Hz).
   */
  public priorityTone() {
    const ctx = this.getAudioContext();
    if (!ctx) return;

    try {
      const now = ctx.currentTime;
      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      const gain = ctx.createGain();

      osc1.type = 'sine';
      osc1.frequency.setValueAtTime(880, now);

      osc2.type = 'sine';
      osc2.frequency.setValueAtTime(1760, now + 0.12);

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.35 * this.masterVolume, now + 0.02);
      gain.gain.setValueAtTime(0.35 * this.masterVolume, now + 0.28);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);

      osc1.connect(gain);
      osc2.connect(gain);
      gain.connect(ctx.destination);

      osc1.start(now);
      osc1.stop(now + 0.12);

      osc2.start(now + 0.12);
      osc2.stop(now + 0.35);
    } catch {
      // AudioContext protection
    }
  }

  /**
   * 911 Call Dispatch Chime — 2-tone melodic notification (E5 -> C5).
   */
  public dispatchChime() {
    const ctx = this.getAudioContext();
    if (!ctx) return;

    try {
      const now = ctx.currentTime;

      // Note 1: E5 (659.25Hz)
      const osc1 = ctx.createOscillator();
      const gain1 = ctx.createGain();
      osc1.type = 'triangle';
      osc1.frequency.setValueAtTime(659.25, now);
      gain1.gain.setValueAtTime(0.001, now);
      gain1.gain.linearRampToValueAtTime(0.4 * this.masterVolume, now + 0.03);
      gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
      osc1.connect(gain1);
      gain1.connect(ctx.destination);
      osc1.start(now);
      osc1.stop(now + 0.23);

      // Note 2: C5 (523.25Hz)
      const osc2 = ctx.createOscillator();
      const gain2 = ctx.createGain();
      osc2.type = 'triangle';
      osc2.frequency.setValueAtTime(523.25, now + 0.18);
      gain2.gain.setValueAtTime(0.001, now + 0.18);
      gain2.gain.linearRampToValueAtTime(0.4 * this.masterVolume, now + 0.21);
      gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.55);
      osc2.connect(gain2);
      gain2.connect(ctx.destination);
      osc2.start(now + 0.18);
      osc2.stop(now + 0.56);
    } catch {
      // AudioContext protection
    }
  }

  /**
   * Realistic Motorola/tactical radio mic click (1400Hz press / 900Hz release).
   */
  public radioMicClick(press: boolean = true) {
    const ctx = this.getAudioContext();
    if (!ctx) return;

    try {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(press ? 1400 : 900, now);

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.2 * this.masterVolume, now + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.045);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(now);
      osc.stop(now + 0.05);
    } catch {
      // AudioContext protection
    }
  }

  /**
   * Bodycam active chirp (1500Hz).
   */
  public bodycamBeep() {
    const ctx = this.getAudioContext();
    if (!ctx) return;

    try {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(1500, now);

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.25 * this.masterVolume, now + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(now);
      osc.stop(now + 0.09);
    } catch {
      // AudioContext protection
    }
  }

  public setMasterVolume(vol: number) {
    this.masterVolume = Math.max(0, Math.min(1, vol));
  }
}

export const sound = new SoundManager();
export const soundManager = sound;
