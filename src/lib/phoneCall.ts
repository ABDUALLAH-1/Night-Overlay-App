/**
 * The character's phone call, as the server has it (/api/phone/:citizenId/calls).
 * Polled while in game, and at once when the server signals over voice chat.
 */
import { callAudio, type CallAudio } from '@/voice/callAudio';

export const PHONE_SIGNAL_EVENT = 'night:phone-signal';
const POLL_MS = 5000;

export interface PhoneCall {
  id: string;
  status: 'ringing' | 'active' | 'ended' | 'missed' | 'declined' | 'unavailable';
  direction: 'in' | 'out';
  /** The other side's number. */
  number: string;
  startedAt: number;
  answeredAt: number | null;
  endedAt: number | null;
  muted: boolean;
}

const time = (value: unknown): number | null => {
  const ms = typeof value === 'number' ? value : typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isFinite(ms) ? ms : null;
};

export function toCall(raw: unknown): PhoneCall | null {
  const c = raw as Record<string, unknown> | null | undefined;
  if (!c || typeof c.callId !== 'string') return null;
  return {
    id: c.callId,
    status: c.status as PhoneCall['status'],
    direction: c.direction === 'in' ? 'in' : 'out',
    number: String(c.number ?? ''),
    startedAt: time(c.startedAt) ?? Date.now(),
    answeredAt: time(c.answeredAt),
    endedAt: time(c.endedAt),
    muted: false,
  };
}

/** The server's status in the phone app's words. */
function appState(c: PhoneCall): string {
  if (c.status === 'active') return 'connected';
  if (c.status === 'ended') return 'completed';
  if (c.status === 'missed' && c.direction === 'out') return 'no_answer';
  return c.status;
}

const appDirection = (c: PhoneCall) => (c.direction === 'in' ? 'incoming' : 'outgoing');

/** A call as the phone app's `call:incoming|state` events carry it. */
export const toAppCall = (c: PhoneCall) => ({
  id: c.id,
  state: appState(c),
  direction: appDirection(c),
  otherNumber: c.number,
  startedAt: c.startedAt,
  answeredAt: c.answeredAt ?? undefined,
  muted: c.muted,
  muteSupported: true,
  speakerSupported: false,
});

/** A call as a row of the phone app's recents list. */
export const toRecent = (c: PhoneCall) => ({
  id: c.id,
  other_number: c.number,
  direction: appDirection(c),
  status: appState(c),
  duration_seconds: c.answeredAt && c.endedAt ? Math.max(0, Math.round((c.endedAt - c.answeredAt) / 1000)) : 0,
  created_at: c.startedAt,
});

export interface CallReply {
  success: boolean;
  call: PhoneCall | null;
  error?: string;
}

export class CallCenter {
  private call: PhoneCall | null = null;
  private citizenId: string | null = null;
  private listeners = new Set<() => void>();
  /** Bumped by every change, so a slow poll can't bring back an older state. */
  private version = 0;
  private audioCallId: string | null = null;
  /** The call is up but there is no sound (no microphone, voice not set up). */
  onAudioError: () => void = () => {};

  private readonly audio: CallAudio;

  constructor(audio: CallAudio) {
    this.audio = audio;
  }

  current = (): PhoneCall | null => this.call;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** Polls for this character until the returned function is called, which also hangs up. */
  watch(citizenId: string): () => void {
    this.citizenId = citizenId;
    const poll = () => void this.refresh();
    poll();
    const timer = setInterval(poll, POLL_MS);
    window.addEventListener(PHONE_SIGNAL_EVENT, poll);
    return () => {
      clearInterval(timer);
      window.removeEventListener(PHONE_SIGNAL_EVENT, poll);
      const call = this.call;
      // Dying or leaving ends my side. A call still ringing for me is left to time out.
      if (call && (call.status === 'active' || (call.status === 'ringing' && call.direction === 'out'))) {
        void this.request(`calls/${encodeURIComponent(call.id)}/hangup`, 'POST');
      }
      this.citizenId = null;
      this.set(null);
    };
  }

  async refresh(): Promise<void> {
    const version = this.version;
    const r = await this.request('calls/current');
    if (r.ok && version === this.version) this.set(this.keepMute(toCall(r.body.call)));
  }

  /** Takes a call the server just returned (dial, answer). */
  apply(call: PhoneCall | null) {
    if (this.citizenId && call) this.set(this.keepMute(call));
  }

  async act(action: 'answer' | 'decline' | 'hangup', callId: string): Promise<CallReply> {
    const r = await this.request(`calls/${encodeURIComponent(callId)}/${action}`, 'POST');
    const call = toCall(r.body.call);
    if (r.ok) this.apply(call);
    else void this.refresh();
    return { success: r.ok, call, error: r.ok ? undefined : String(r.body.error || 'request_failed') };
  }

  async setMuted(muted: boolean): Promise<boolean> {
    if (!this.call || this.call.status !== 'active') return false;
    await this.audio.setMuted(muted);
    this.set({ ...this.call, muted });
    return true;
  }

  /** Mute is ours alone; the server doesn't know it. */
  private keepMute(next: PhoneCall | null) {
    return next && this.call?.id === next.id ? { ...next, muted: this.call.muted } : next;
  }

  private set(next: PhoneCall | null) {
    const before = this.call;
    if (next?.id === before?.id && next?.status === before?.status && next?.muted === before?.muted) return;
    this.call = next;
    this.version++;
    this.syncAudio();
    for (const listener of this.listeners) listener();
  }

  /** Sound is on exactly while a call is active. */
  private syncAudio() {
    const wanted = this.call?.status === 'active' ? this.call.id : null;
    if (wanted === this.audioCallId) return;
    if (this.audioCallId) this.audio.leave();
    this.audioCallId = wanted;
    if (wanted) void this.joinAudio(wanted);
  }

  private async joinAudio(callId: string) {
    const r = await this.request(`calls/${encodeURIComponent(callId)}/voice`);
    if (this.audioCallId !== callId) return;
    try {
      if (!r.ok) throw new Error(String(r.body.error));
      await this.audio.join(String(r.body.url), String(r.body.token));
    } catch (err) {
      console.warn('[PhoneCall] no call audio:', err);
      if (this.audioCallId === callId) this.onAudioError();
    }
  }

  private async request(path: string, method = 'GET'): Promise<{ ok: boolean; body: Record<string, unknown> }> {
    if (!this.citizenId) return { ok: false, body: {} };
    try {
      const res = await fetch(`/api/phone/${encodeURIComponent(this.citizenId)}/${path}`, {
        method,
        headers: { 'Content-Type': 'application/json', 'x-nightos-client': 'desktop' },
      });
      const body = await res.json().catch(() => ({}));
      return { ok: res.ok && body.success !== false, body };
    } catch {
      return { ok: false, body: { error: 'request_failed' } };
    }
  }
}

export const callCenter = new CallCenter(callAudio);
