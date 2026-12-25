/**
 * The phone's CrewLink app (docs/PHONE.md, part 7b): the server's groups in
 * the app's words. There is no sign-in: a profile is only a name and a photo.
 */
import { mediaUrl, type MediaPhone } from './phoneMedia';
import type { Row } from './phoneCompanies';

const rows = (value: unknown): Row[] => (Array.isArray(value) ? value : []);
/** The server keeps no group colours; the app needs one to draw with. */
const COLOUR = 'cyan';

const picture = async (phone: MediaPhone, mediaId: unknown) => (mediaId ? ((await mediaUrl(phone, String(mediaId))) ?? null) : null);

export async function toCrewMembers(phone: MediaPhone, members: unknown) {
  return Promise.all(
    rows(members).map(async (m) => ({ ...m, username: String(m.name ?? ''), avatarUrl: await picture(phone, m.avatarMediaId) }))
  );
}

export function toCrewPings(pings: unknown, members: Row[]) {
  const names = new Map(members.map((m) => [m.id, String(m.name ?? '')]));
  return rows(pings).map((p) => ({ ...p, creatorProfileId: p.createdBy, creatorUsername: names.get(p.createdBy) ?? '' }));
}

export async function toCrewState(phone: MediaPhone, body: Row) {
  const profile = (body.profile ?? {}) as Row;
  const active = body.activeGroup as Row | null | undefined;
  const members = active ? rows(active.members) : [];
  return {
    authenticated: Boolean(profile.exists),
    profile: profile.exists
      ? {
          id: profile.id,
          username: String(profile.displayName ?? ''),
          avatarMediaId: profile.avatarMediaId ?? null,
          avatarUrl: await picture(phone, profile.avatarMediaId),
          mapVisible: profile.sharing !== false,
          overheadVisible: false,
        }
      : null,
    groups: rows(body.groups).map((g) => ({ ...g, colour: COLOUR, isOwner: g.role === 'owner' })),
    activeGroup: active
      ? {
          ...active,
          colour: COLOUR,
          isOwner: active.role === 'owner',
          inviteCode: active.code ?? null,
          memberCount: members.length,
          // Guests only watch; everyone above them may ping.
          allowMemberPings: active.role !== 'guest',
          overheadAllowed: false,
          members: await toCrewMembers(phone, members),
          pings: toCrewPings(active.pings, members),
        }
      : null,
    invitations: rows(body.invitations).map((i) => ({ ...i, inviterUsername: String(i.inviterName ?? ''), colour: COLOUR })),
    limits: body.limits ?? null,
  };
}
