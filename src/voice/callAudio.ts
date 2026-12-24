/** Sound of one phone call: its own LiveKit room, apart from proximity and radio. */
import type { Room } from 'livekit-client';

export interface CallAudio {
  join(url: string, token: string): Promise<void>;
  leave(): void;
  setMuted(muted: boolean): Promise<void>;
}

let room: Room | null = null;
let generation = 0;

export const callAudio: CallAudio = {
  async join(url, token) {
    const mine = ++generation;
    const { Room, RoomEvent, Track } = await import('livekit-client');
    const next = new Room();
    next.on(RoomEvent.TrackSubscribed, (track) => {
      if (track.kind !== Track.Kind.Audio) return;
      document.body.appendChild(track.attach());
    });
    next.on(RoomEvent.TrackUnsubscribed, (track) => {
      for (const element of track.detach()) element.remove();
    });
    await next.connect(url, token);
    // Hung up while connecting.
    if (mine !== generation) return void next.disconnect();
    room = next;
    await next.localParticipant.setMicrophoneEnabled(true);
  },
  leave() {
    generation++;
    void room?.disconnect();
    room = null;
  },
  async setMuted(muted) {
    await room?.localParticipant.setMicrophoneEnabled(!muted);
  },
};
