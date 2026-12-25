/**
 * The phone's CityMarkt app (docs/PHONE.md, part 7b): adverts only. Buyers call
 * or message the number; there are no offers, favourites or sold states.
 */
import { mediaUrl, type MediaPhone } from './phoneMedia';
import type { Row } from './phoneCompanies';

const picture = async (phone: MediaPhone, mediaId: unknown) => (mediaId ? ((await mediaUrl(phone, String(mediaId))) ?? '') : '');

export async function toAppListing(phone: MediaPhone, listing: Row) {
  const seller = (listing.seller ?? {}) as Row;
  const images = (
    await Promise.all(
      (Array.isArray(listing.images) ? (listing.images as Row[]) : []).map(async ({ mediaId }) => {
        const url = await picture(phone, mediaId);
        return { media_id: String(mediaId), url, gradient: url ? `url("${url}") center / cover` : '' };
      })
    )
  ).filter((i) => i.url);
  return {
    id: listing.id,
    title: String(listing.title ?? ''),
    description: String(listing.description ?? ''),
    category: listing.category,
    item_condition: listing.condition,
    district: listing.district,
    price_type: listing.priceType,
    price: listing.price ?? null,
    show_phone: Boolean(listing.showPhone ?? listing.number),
    phone_number: listing.number ? String(listing.number) : '',
    images,
    image: images[0]?.gradient ?? '',
    seller_name: String(seller.name ?? ''),
    seller_avatar: await picture(phone, seller.avatarMediaId),
    is_owner: Boolean(listing.isOwner),
    is_favorite: false,
    status: 'active',
    revision: 1,
    created_at: listing.createdAt,
  };
}

export async function toAppMarketProfile(phone: MediaPhone, profile: Row) {
  return {
    exists: Boolean(profile.exists),
    display_name: String(profile.displayName ?? ''),
    bio: String(profile.bio ?? ''),
    avatar_media_id: profile.avatarMediaId ?? 0,
    avatar_url: await picture(phone, profile.avatarMediaId),
  };
}
