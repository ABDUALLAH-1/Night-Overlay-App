/**
 * The phone's social apps (docs/PHONE.md, part 7c): the server's accounts and
 * posts under the field names the bundled apps use. No verification badges.
 */
import { mediaUrl, type MediaPhone } from './phoneMedia';
import type { Row } from './phoneCompanies';

/** The apps point at people by id, the server by username. */
export type SocialNames = Map<string, string>;

const picture = async (phone: MediaPhone, mediaId: unknown) => (mediaId ? ((await mediaUrl(phone, String(mediaId))) ?? '') : '');

const list = (value: unknown): Row[] => (Array.isArray(value) ? value : []);

export async function toSocialProfile(phone: MediaPhone, names: SocialNames, account: Row) {
  const handle = String(account.username ?? '');
  if (account.id) names.set(String(account.id), handle);
  return {
    id: String(account.id ?? ''),
    handle,
    display_name: String(account.displayName ?? handle),
    bio: String(account.bio ?? ''),
    private: Boolean(account.private),
    avatar_media_id: account.avatarMediaId ?? 0,
    avatar_url: await picture(phone, account.avatarMediaId),
    verified: false,
  };
}

export async function toSocialPost(phone: MediaPhone, names: SocialNames, post: Row) {
  const author = await toSocialProfile(phone, names, (post.author ?? {}) as Row);
  const media = await Promise.all(
    list(post.media).map(async ({ mediaId }) => ({ id: String(mediaId), url: await picture(phone, mediaId), media_type: 'photo' }))
  );
  return {
    ...author,
    id: String(post.id),
    profile_id: author.id,
    caption: String(post.text ?? ''),
    body: String(post.text ?? ''),
    location: String(post.location ?? ''),
    media: media.filter((m) => m.url),
    url: media[0]?.url ?? '',
    media_type: 'photo',
    // A reply hangs under the comment it answers.
    parent_id: post.replyToId ?? null,
    // Feather calls these by other names; a reply there is a comment on a post.
    reply_to_id: post.parentId ?? null,
    reply_count: Number(post.replyCount) || 0,
    is_bookmarked: Boolean(post.isSaved),
    like_count: Number(post.likeCount) || 0,
    comment_count: Number(post.replyCount) || 0,
    view_count: 0,
    is_liked: Boolean(post.isLiked),
    is_saved: Boolean(post.isSaved),
    seen: Boolean(post.isViewed),
    is_owner: Boolean(post.isOwner),
    comments_enabled: post.commentsEnabled !== false,
    created_at: post.createdAt,
  };
}

export async function toSocialActivity(phone: MediaPhone, names: SocialNames, activity: Row) {
  const actor = await toSocialProfile(phone, names, (activity.actor ?? {}) as Row);
  return {
    ...actor,
    id: String(activity.id),
    profile_id: actor.id,
    kind: String(activity.type),
    post_id: activity.targetId ?? null,
    read_at: activity.read ? activity.createdAt : null,
    created_at: activity.createdAt,
  };
}

/** The app's report reasons, and the server's. */
export const REPORT_REASONS: Record<string, string> = {
  spam: 'spam',
  harassment: 'harassment',
  dangerous: 'offensive',
  illegal: 'prohibited',
  other: 'other',
};

/** One open report in the staff view. It covers every app, adverts included. */
export function toSocialReport(report: Row) {
  const target = (report.target ?? {}) as Row;
  const reason = String(report.reason);
  return {
    id: String(report.id),
    target_type: report.targetType === 'account' ? 'profile' : 'post',
    reason: Object.keys(REPORT_REASONS).find((key) => REPORT_REASONS[key] === reason) ?? 'other',
    details: [report.app, target.username, target.title, target.text, report.details].filter(Boolean).join(' · '),
  };
}
