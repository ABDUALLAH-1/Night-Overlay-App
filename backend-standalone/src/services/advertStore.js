// ============================================================
// Night Town API - CityMarkt and LocalPages (docs/PHONE.md, part 7b)
// Adverts only, free, removed after 7 days. Buyers call or message; money and
// items move through the bank and Give. A profile per character in each app
// (no password); staff may remove any advert.
// ============================================================

const crypto = require('node:crypto');
const { usable } = require('./cityApps');
const mediaStore = require('./mediaStore');

const LISTINGS = 'market_listings';
const POSTS = 'local_posts';
const PROFILES = 'app_accounts';
const PAGE = 20;
const MAX_IMAGES = 6;
const MAX_LIVE = 20; // live adverts per character in each app
const MAX_LIKES = 500;
const LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;
const APPS = ['citymarkt', 'localpages'];
const CATEGORIES = ['vehicles', 'property', 'electronics', 'clothing', 'tools', 'leisure', 'services', 'jobs', 'wanted', 'other'];
const CONDITIONS = ['new', 'very_good', 'used', 'defective'];
const DISTRICTS = ['los_santos', 'vinewood', 'vespucci', 'south_los_santos', 'sandy_shores', 'paleto_bay', 'blaine_county'];
const PRICE_TYPES = ['fixed', 'negotiable', 'free'];
const POST_CATEGORIES = ['recommendation', 'wanted', 'service', 'event', 'place', 'community'];
const SORTS = { newest: { createdAt: -1 }, price_asc: { price: 1 }, price_desc: { price: -1 } };

const ok = (body) => ({ status: 200, body: { success: true, ...body } });
const fail = (status, error, message) => ({ status, body: { success: false, error, message } });
const invalid = (message) => fail(400, 'invalid_request', message);
const NOT_FOUND = () => fail(404, 'advert_not_found', 'This advert is gone.');
const DENIED = () => fail(403, 'not_authorized', 'This is not your advert.');
const NO_PROFILE = () => fail(409, 'profile_required', 'Create your profile first.');
const TOO_MANY = () => fail(409, 'advert_limit', `At most ${MAX_LIVE} adverts at a time.`);

let now = () => Date.now();
/** Tests only: stand-in for the clock. */
const setClock = (fake) => { now = fake || (() => Date.now()); };

const newId = (prefix) => `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
const line = (value, max) => (typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max) : '');
const text = (value, max) =>
  typeof value === 'string' ? value.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim().slice(0, max) : '';
const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const ms = (date) => (date ? new Date(date).getTime() : null);
// MongoDB removes expired adverts up to a minute late, so reads filter too.
const live = () => ({ expiresAt: { $gt: new Date(now()) } });
const isStaff = (me) => me.perms.level > 0;

// ------------------------------------------------------------ Profiles

const profileView = (doc) =>
  doc
    ? { exists: true, displayName: doc.displayName, bio: doc.bio || '', avatarMediaId: doc.avatarMediaId || null }
    : { exists: false, displayName: '', bio: '', avatarMediaId: null };

const findProfile = (db, app, citizenId) => db.collection(PROFILES).findOne({ app, citizenId });

async function profile(db, phone, me, app) {
  if (!APPS.includes(app)) return invalid('Unknown app.');
  return ok({ profile: profileView(await findProfile(db, app, me.ref.citizenId)) });
}

/** A picture that is new on this advert or profile must be a photo on this phone. */
async function checkPhotos(db, phone, ids, kept = []) {
  for (const mediaId of ids.filter((id) => !kept.includes(id))) {
    const media = await mediaStore.sendable(db, phone, mediaId);
    if (media?.kind !== 'photo') return fail(400, 'invalid_image', 'Pick a photo from this phone.');
  }
  for (const mediaId of ids) await mediaStore.publish(db, mediaId);
  return null;
}

async function writeProfile(db, phone, me, app, input) {
  const displayName = line(input?.displayName, 40);
  if (displayName.length < 2) return fail(400, 'invalid_profile', 'Choose a name of at least 2 letters.');
  const existing = await findProfile(db, app, me.ref.citizenId);
  const avatarMediaId = input.avatarMediaId ? String(input.avatarMediaId) : null;
  if (avatarMediaId) {
    const error = await checkPhotos(db, phone, [avatarMediaId], [existing?.avatarMediaId]);
    if (error) return error;
  }
  const at = new Date(now());
  const set = { robloxId: me.ref.robloxId, displayName, bio: line(input.bio, 160), updatedAt: at, ...(avatarMediaId ? { avatarMediaId } : {}) };
  await db.collection(PROFILES).updateOne(
    { app, citizenId: me.ref.citizenId },
    { $set: set, $setOnInsert: { app, citizenId: me.ref.citizenId, createdAt: at }, ...(avatarMediaId ? {} : { $unset: { avatarMediaId: '' } }) },
    { upsert: true }
  );
  return ok({ profile: profileView({ ...set, avatarMediaId }) });
}

async function saveProfile(db, phone, me, app, input) {
  return APPS.includes(app) ? writeProfile(db, phone, me, app, input) : invalid('Unknown app.');
}

/** Shown names come from the app profile, never from the character. */
async function authors(db, app, ids) {
  const docs = await db.collection(PROFILES).find({ app, citizenId: { $in: [...new Set(ids)] } }).toArray();
  return new Map(docs.map((d) => [d.citizenId, { name: d.displayName, avatarMediaId: d.avatarMediaId || null }]));
}
const UNKNOWN = { name: '', avatarMediaId: null };

const imageList = (ids) => (ids || []).map((mediaId) => ({ mediaId }));
const imageIds = (input) => (Array.isArray(input?.imageMediaIds) ? [...new Set(input.imageMediaIds.map(String))] : []);

const liveCount = (db, collection, key, citizenId) => db.collection(collection).countDocuments({ ...live(), [key]: citizenId });

// ------------------------------------------------------------ CityMarkt

const listingView = (me, doc, names) => ({
  id: doc.listingId,
  title: doc.title,
  description: doc.description || '',
  category: doc.category,
  condition: doc.condition,
  district: doc.district,
  priceType: doc.priceType,
  price: doc.priceType === 'free' ? null : doc.price,
  number: doc.showPhone ? doc.number : null,
  showPhone: !!doc.showPhone,
  images: imageList(doc.imageMediaIds),
  seller: names.get(doc.seller.citizenId) || UNKNOWN,
  isOwner: doc.seller.citizenId === me.ref.citizenId,
  createdAt: ms(doc.createdAt),
  expiresAt: ms(doc.expiresAt),
});

async function listingViews(db, me, docs) {
  const names = await authors(db, 'citymarkt', docs.map((d) => d.seller.citizenId));
  return docs.map((doc) => listingView(me, doc, names));
}

async function paged(db, collection, filter, sort, offset) {
  const skip = Math.min(Math.max(Math.trunc(Number(offset)) || 0, 0), 1000);
  return db.collection(collection).find(filter).sort(sort).skip(skip).limit(PAGE + 1).toArray();
}

const searched = (search) => {
  const words = line(search, 60);
  return words ? { title: { $regex: escapeRegex(words), $options: 'i' } } : {};
};

async function listings(db, phone, me, query = {}) {
  const filter = {
    ...live(),
    ...searched(query.search),
    ...(CATEGORIES.includes(query.category) ? { category: query.category } : {}),
    ...(DISTRICTS.includes(query.district) ? { district: query.district } : {}),
  };
  const sort = Object.hasOwn(SORTS, query.sort) ? SORTS[query.sort] : SORTS.newest;
  const docs = await paged(db, LISTINGS, filter, sort, query.offset);
  return ok({ items: await listingViews(db, me, docs.slice(0, PAGE)), hasMore: docs.length > PAGE });
}

async function ownListings(db, phone, me) {
  const docs = await db.collection(LISTINGS).find({ ...live(), 'seller.citizenId': me.ref.citizenId }).sort({ createdAt: -1 }).limit(MAX_LIVE).toArray();
  return ok({ items: await listingViews(db, me, docs) });
}

const findListing = (db, id) => db.collection(LISTINGS).findOne({ ...live(), listingId: String(id) });

async function listing(db, phone, me, id) {
  const doc = await findListing(db, id);
  return doc ? ok({ listing: (await listingViews(db, me, [doc]))[0] }) : NOT_FOUND();
}

async function listingFields(db, phone, input, kept) {
  const title = line(input?.title, 70);
  const description = text(input?.description, 2000);
  const priceType = input?.priceType;
  const price = priceType === 'free' ? 0 : Number(input?.price);
  const ids = imageIds(input);
  if (title.length < 5 || description.length < 20) return { error: invalid('Give a title (5 letters) and a description (20 letters).') };
  if (!CATEGORIES.includes(input.category) || !CONDITIONS.includes(input.condition) || !DISTRICTS.includes(input.district) || !PRICE_TYPES.includes(priceType)) {
    return { error: invalid('Choose a category, condition, district and price type.') };
  }
  if (priceType !== 'free' && !(Number.isInteger(price) && price >= 1 && price <= 1e9)) return { error: invalid('Give a whole price above zero.') };
  if (ids.length > MAX_IMAGES) return { error: invalid(`At most ${MAX_IMAGES} pictures.`) };
  const error = await checkPhotos(db, phone, ids, kept);
  if (error) return { error };
  return {
    fields: {
      title, description, category: input.category, condition: input.condition, district: input.district,
      priceType, price, showPhone: input.showPhone === true, number: phone.phoneNumber, imageMediaIds: ids,
    },
  };
}

async function createListing(db, phone, me, input) {
  if (!(await findProfile(db, 'citymarkt', me.ref.citizenId))) return NO_PROFILE();
  if ((await liveCount(db, LISTINGS, 'seller.citizenId', me.ref.citizenId)) >= MAX_LIVE) return TOO_MANY();
  const { fields, error } = await listingFields(db, phone, input);
  if (error) return error;
  const at = now();
  const doc = { listingId: newId('lst'), seller: me.ref, ...fields, createdAt: new Date(at), expiresAt: new Date(at + LIFETIME_MS) };
  await db.collection(LISTINGS).insertOne({ ...doc });
  return ok({ listing: (await listingViews(db, me, [doc]))[0] });
}

/** Editing keeps the original expiry. */
async function updateListing(db, phone, me, id, input) {
  const doc = await findListing(db, id);
  if (!doc) return NOT_FOUND();
  if (doc.seller.citizenId !== me.ref.citizenId) return DENIED();
  const { fields, error } = await listingFields(db, phone, input, doc.imageMediaIds);
  if (error) return error;
  await db.collection(LISTINGS).updateOne({ listingId: doc.listingId }, { $set: fields });
  return ok({ listing: (await listingViews(db, me, [{ ...doc, ...fields }]))[0] });
}

async function deleteListing(db, phone, me, id) {
  const doc = await findListing(db, id);
  if (!doc) return NOT_FOUND();
  if (doc.seller.citizenId !== me.ref.citizenId && !isStaff(me)) return DENIED();
  await db.collection(LISTINGS).deleteOne({ listingId: doc.listingId });
  return ok({});
}

// ------------------------------------------------------------ LocalPages

const postView = (me, doc, names) => ({
  id: doc.postId,
  title: doc.title,
  body: doc.body || '',
  category: doc.category,
  listingId: doc.listingId || null,
  images: imageList(doc.imageMediaIds),
  author: names.get(doc.author.citizenId) || UNKNOWN,
  likeCount: (doc.reactions || []).length,
  isLiked: (doc.reactions || []).includes(me.ref.citizenId),
  isOwner: doc.author.citizenId === me.ref.citizenId,
  createdAt: ms(doc.createdAt),
  expiresAt: ms(doc.expiresAt),
});

async function postViews(db, me, docs) {
  const names = await authors(db, 'localpages', docs.map((d) => d.author.citizenId));
  return docs.map((doc) => postView(me, doc, names));
}

async function posts(db, phone, me, query = {}) {
  const filter = {
    ...live(),
    ...searched(query.search),
    ...([...POST_CATEGORIES, 'citymarkt'].includes(query.category) ? { category: query.category } : {}),
  };
  const docs = await paged(db, POSTS, filter, { createdAt: -1 }, query.offset);
  return ok({ items: await postViews(db, me, docs.slice(0, PAGE)), hasMore: docs.length > PAGE });
}

async function ownPosts(db, phone, me) {
  const docs = await db.collection(POSTS).find({ ...live(), 'author.citizenId': me.ref.citizenId }).sort({ createdAt: -1 }).limit(MAX_LIVE).toArray();
  return ok({ items: await postViews(db, me, docs) });
}

const findPost = (db, id) => db.collection(POSTS).findOne({ ...live(), postId: String(id) });

async function post(db, phone, me, id) {
  const doc = await findPost(db, id);
  return doc ? ok({ post: (await postViews(db, me, [doc]))[0] }) : NOT_FOUND();
}

async function mayPost(db, me) {
  if (!(await findProfile(db, 'localpages', me.ref.citizenId))) return NO_PROFILE();
  if ((await liveCount(db, POSTS, 'author.citizenId', me.ref.citizenId)) >= MAX_LIVE) return TOO_MANY();
  return null;
}

async function savePost(db, me, fields) {
  const at = now();
  const doc = { postId: newId('pst'), author: me.ref, reactions: [], ...fields, createdAt: new Date(at), expiresAt: new Date(at + LIFETIME_MS) };
  await db.collection(POSTS).insertOne({ ...doc });
  return ok({ post: (await postViews(db, me, [doc]))[0] });
}

async function createPost(db, phone, me, input) {
  const refused = await mayPost(db, me);
  if (refused) return refused;
  const title = line(input?.title, 80);
  const body = text(input?.body, 1500);
  const ids = imageIds(input);
  if (!title || !body || !POST_CATEGORIES.includes(input?.category)) return invalid('A post needs a title, a text and a category.');
  if (ids.length > MAX_IMAGES) return invalid(`At most ${MAX_IMAGES} pictures.`);
  const error = await checkPhotos(db, phone, ids);
  if (error) return error;
  return savePost(db, me, { title, body, category: input.category, imageMediaIds: ids });
}

/** Puts one of your CityMarkt adverts on LocalPages too. */
async function shareListing(db, phone, me, input) {
  const refused = await mayPost(db, me);
  if (refused) return refused;
  const doc = await findListing(db, input?.listingId);
  if (!doc) return NOT_FOUND();
  if (doc.seller.citizenId !== me.ref.citizenId) return DENIED();
  return savePost(db, me, {
    title: doc.title, body: (doc.description || '').slice(0, 1500), category: 'citymarkt',
    listingId: doc.listingId, imageMediaIds: doc.imageMediaIds || [],
  });
}

async function likePost(db, phone, me, id, input) {
  const doc = await findPost(db, id);
  if (!doc) return NOT_FOUND();
  const likes = new Set(doc.reactions || []);
  if (input?.active === false) {
    await db.collection(POSTS).updateOne({ postId: doc.postId }, { $pull: { reactions: me.ref.citizenId } });
  } else if (likes.size < MAX_LIKES) {
    await db.collection(POSTS).updateOne({ postId: doc.postId }, { $addToSet: { reactions: me.ref.citizenId } });
  }
  return ok({});
}

async function deletePost(db, phone, me, id) {
  const doc = await findPost(db, id);
  if (!doc) return NOT_FOUND();
  if (doc.author.citizenId !== me.ref.citizenId && !isStaff(me)) return DENIED();
  await db.collection(POSTS).deleteOne({ postId: doc.postId });
  return ok({});
}

module.exports = {
  profile: usable(profile),
  saveProfile: usable(saveProfile),
  listings: usable(listings),
  ownListings: usable(ownListings),
  listing: usable(listing),
  createListing: usable(createListing),
  updateListing: usable(updateListing),
  deleteListing: usable(deleteListing),
  posts: usable(posts),
  ownPosts: usable(ownPosts),
  post: usable(post),
  createPost: usable(createPost),
  shareListing: usable(shareListing),
  likePost: usable(likePost),
  deletePost: usable(deletePost),
  writeProfile,
  setClock,
};
