/**
 * The phone's LocalPages app (docs/PHONE.md, part 7b): the server's posts and
 * profiles in the app's words. No account, no saved posts, no districts.
 */
import { mediaUrl, type MediaPhone } from './phoneMedia';
import type { Row } from './phoneCompanies';

const picture = async (phone: MediaPhone, mediaId: unknown) => (mediaId ? ((await mediaUrl(phone, String(mediaId))) ?? '') : '');

export async function toAppPost(phone: MediaPhone, post: Row) {
  const author = (post.author ?? {}) as Row;
  const images = (
    await Promise.all(
      (Array.isArray(post.images) ? (post.images as Row[]) : []).map(async ({ mediaId }) => {
        const url = await picture(phone, mediaId);
        return { media_id: String(mediaId), url, gradient: url ? `url("${url}") center / cover` : '' };
      })
    )
  ).filter((i) => i.url);
  return {
    id: post.id,
    title: String(post.title ?? ''),
    body: String(post.body ?? ''),
    category: post.category,
    district: '',
    source_type: post.listingId ? 'citymarkt' : 'post',
    citymarkt_listing_id: post.listingId ?? null,
    citymarkt_price: null,
    images,
    image: images[0]?.gradient ?? '',
    author_name: String(author.name ?? ''),
    author_avatar: await picture(phone, author.avatarMediaId),
    like_count: Number(post.likeCount) || 0,
    is_liked: Boolean(post.isLiked),
    is_saved: false,
    is_owner: Boolean(post.isOwner),
    created_at: post.createdAt,
  };
}

export async function toAppPageProfile(phone: MediaPhone, profile: Row, posts: number) {
  return {
    exists: Boolean(profile.exists),
    handle: String(profile.displayName ?? ''),
    bio: String(profile.bio ?? ''),
    avatar_media_id: profile.avatarMediaId ?? 0,
    avatar_url: await picture(phone, profile.avatarMediaId),
    post_count: posts,
  };
}
