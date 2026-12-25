// ============================================================
// Night Town API - Phone persistence routes
// /api/phone/:citizenId/*?device= : saved phone state, contacts, notes and
// passcode of a phone held by a character the caller owns.
// ============================================================

const express = require('express');
const { getDb } = require('../db');
const { requireAuth } = require('../middleware/auth');
const { protectedLimiter } = require('../middleware/rateLimiter');
const logger = require('../logger');
const phoneStore = require('../services/phoneStore');
const calls = require('../services/callStore');
const messages = require('../services/messageStore');
const dispatch = require('../services/dispatch');
const media = require('../services/mediaStore');
const apps = require('../services/phoneApps');
const city = require('../services/cityApps');
const ads = require('../services/advertStore');
const crew = require('../services/crewStore');
const companies = require('../services/companyStore');
const appAccounts = require('../services/appAccounts');
const darkChat = require('../services/darkChat');
const social = require('../services/socialStore');
const mail = require('../services/mailStore');
const reports = require('../services/appReports');
const { getAuthConfig } = require('../config');
const { createRateLimiter } = require('../middleware/rateLimiter');

const router = express.Router();

/** Resolves the caller's phone, runs `action(db, phone, req)` and sends its { status, body }. */
function phoneRoute(label, action) {
  return async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ success: false, error: 'database_unavailable' });
    try {
      const { phone, error } = await phoneStore.resolvePhone(db, {
        citizenId: String(req.params.citizenId),
        robloxId: req.robloxUser.id,
        deviceId: typeof req.query.device === 'string' ? req.query.device : undefined,
      });
      if (error) return res.status(error.status).json(error.body);
      const result = await action(db, phone, req);
      if (result.file) {
        res.set({ 'Content-Type': result.mime, 'Cache-Control': 'private, max-age=86400' });
        return res.status(result.status).send(result.file);
      }
      res.status(result.status).json(result.body);
    } catch (err) {
      logger.error(`[Phone] ${label} failed:`, { error: err.message }, req.id);
      res.status(500).json({ success: false, error: 'internal_error' });
    }
  };
}

const body = (req) => (req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {});
const base = '/api/phone/:citizenId';
const guard = [protectedLimiter, requireAuth];

router.get(`${base}/state`, guard, phoneRoute('State load', (db, phone) => phoneStore.getState(db, phone)));

router.put(
  `${base}/state/:namespace`,
  guard,
  phoneRoute('State save', (db, phone, req) => phoneStore.saveNamespace(db, phone, req.params.namespace, body(req)))
);

router.get(`${base}/contacts`, guard, phoneRoute('Contacts load', (db, phone) => phoneStore.listContacts(db, phone)));
router.put(`${base}/contacts`, guard, phoneRoute('Contact save', (db, phone, req) => phoneStore.saveContact(db, phone, body(req))));
router.delete(
  `${base}/contacts/:id`,
  guard,
  phoneRoute('Contact delete', (db, phone, req) => phoneStore.deleteContact(db, phone, req.params.id))
);

router.get(`${base}/notes`, guard, phoneRoute('Notes load', (db, phone) => phoneStore.listNotes(db, phone)));
router.put(`${base}/notes`, guard, phoneRoute('Note save', (db, phone, req) => phoneStore.saveNote(db, phone, body(req))));
router.delete(
  `${base}/notes/:id`,
  guard,
  phoneRoute('Note delete', (db, phone, req) => phoneStore.deleteNote(db, phone, req.params.id))
);

router.post(`${base}/passcode`, guard, phoneRoute('Passcode set', (db, phone, req) => phoneStore.setPasscode(db, phone, body(req))));
router.post(
  `${base}/passcode/change`,
  guard,
  phoneRoute('Passcode change', (db, phone, req) => phoneStore.changePasscode(db, phone, body(req)))
);
router.post(
  `${base}/passcode/disable`,
  guard,
  phoneRoute('Passcode disable', (db, phone, req) => phoneStore.disablePasscode(db, phone, body(req)))
);
router.post(
  `${base}/passcode/verify`,
  guard,
  phoneRoute('Passcode verify', (db, phone, req) => phoneStore.verifyPasscode(db, phone, body(req)))
);

// Only a phone owner may look numbers up (bank transfers by phone number).
router.get(
  `${base}/directory/:number`,
  guard,
  phoneRoute('Number lookup', (db, phone, req) =>
    phone.locked
      ? { status: 423, body: { success: false, error: 'passcode_required' } }
      : phoneStore.lookupNumber(db, req.params.number)
  )
);

// Calls. `current`, answering and audio cover every phone the character holds.
const dialLimit = createRateLimiter({ windowMs: 60000, maxRequests: 20, name: 'calls' });

function callRoute(label, action) {
  return async (req, res) => {
    const db = getDb();
    if (!db) return res.status(503).json({ success: false, error: 'database_unavailable' });
    try {
      const who = { citizenId: String(req.params.citizenId), robloxId: req.robloxUser.id };
      const result = await action(db, who, req);
      res.status(result.status).json(result.body);
    } catch (err) {
      logger.error(`[Phone] ${label} failed:`, { error: err.message }, req.id);
      res.status(500).json({ success: false, error: 'internal_error' });
    }
  };
}

router.get(`${base}/calls/current`, guard, callRoute('Call poll', (db, who) => calls.current(db, who)));
for (const action of ['answer', 'decline', 'hangup']) {
  router.post(
    `${base}/calls/:callId/${action}`,
    guard,
    callRoute(`Call ${action}`, (db, who, req) => calls.act(db, who, req.params.callId, action))
  );
}
router.get(`${base}/calls/:callId/voice`, guard, callRoute('Call voice', (db, who, req) => calls.voice(db, who, req.params.callId)));
router.post(`${base}/calls`, guard, dialLimit, phoneRoute('Dial', (db, phone, req) => calls.dial(db, phone, body(req))));
router.get(`${base}/calls`, guard, phoneRoute('Recent calls', (db, phone) => calls.recents(db, phone)));
router.get(`${base}/blocked`, guard, phoneRoute('Block list', (db, phone) => calls.blockedList(db, phone)));
router.put(
  `${base}/blocked`,
  guard,
  phoneRoute('Block number', (db, phone, req) => calls.changeBlocked(db, phone, body(req).number, true))
);
router.delete(
  `${base}/blocked/:number`,
  guard,
  phoneRoute('Unblock number', (db, phone, req) => calls.changeBlocked(db, phone, req.params.number, false))
);

// Text messages
const sendLimit = createRateLimiter({ windowMs: 60000, maxRequests: 30, name: 'messages' });

router.get(`${base}/messages`, guard, phoneRoute('Conversations', (db, phone) => messages.conversations(db, phone)));
router.get(
  `${base}/messages/:conversationId`,
  guard,
  phoneRoute('Thread', (db, phone, req) => messages.thread(db, phone, req.params.conversationId, req.query.before))
);
router.post(`${base}/messages`, guard, sendLimit, phoneRoute('Send', (db, phone, req) => messages.send(db, phone, body(req))));
router.delete(
  `${base}/messages/:conversationId`,
  guard,
  phoneRoute('Conversation delete', (db, phone, req) => messages.deleteConversation(db, phone, req.params.conversationId))
);
router.delete(
  `${base}/messages/:conversationId/:messageId`,
  guard,
  phoneRoute('Message delete', (db, phone, req) =>
    messages.deleteMessage(db, phone, req.params.conversationId, req.params.messageId)
  )
);

// 911. No unlock needed; the call appears on the MDT dispatch board.
const emergencyLimit = createRateLimiter({ windowMs: 60000, maxRequests: 10, name: 'emergency' });
router.post(
  `${base}/911`,
  guard,
  emergencyLimit,
  phoneRoute('Emergency call', (db, phone, req) => dispatch.emergencyFromPhone(db, phone, req.robloxUser.id, body(req)))
);

// Photos and voice notes. The upload body is the file itself.
const uploadLimit = createRateLimiter({ windowMs: 60000, maxRequests: 20, name: 'media' });
const rawFile = express.raw({ type: media.MIME_TYPES, limit: media.MAX_BYTES });
const readFileBody = (req, res, next) =>
  rawFile(req, res, (err) => {
    if (!err) return next();
    const tooLarge = err.type === 'entity.too.large';
    res.status(tooLarge ? 413 : 400).json({ success: false, error: tooLarge ? 'file_too_large' : 'invalid_input' });
  });

router.get(`${base}/media`, guard, phoneRoute('Media list', (db, phone, req) => media.list(db, phone, req.query)));
router.post(
  `${base}/media`,
  guard,
  uploadLimit,
  readFileBody,
  phoneRoute('Media upload', (db, phone, req) =>
    media.upload(db, phone, { mime: String(req.headers['content-type'] || '').split(';')[0].trim(), data: req.body, query: req.query })
  )
);
router.get(
  `${base}/media/:mediaId`,
  guard,
  phoneRoute('Media read', (db, phone, req) => media.read(db, phone, req.params.mediaId))
);
router.put(
  `${base}/media/:mediaId`,
  guard,
  phoneRoute('Media change', (db, phone, req) => media.update(db, phone, req.params.mediaId, body(req)))
);
router.delete(
  `${base}/media/:mediaId`,
  guard,
  phoneRoute('Media delete', (db, phone, req) => media.remove(db, phone, req.params.mediaId))
);

// Map and Calendar (part 7a).
router.get(`${base}/map/markers`, guard, phoneRoute('Markers', (db, phone) => apps.markers(db, phone)));
router.post(`${base}/map/markers`, guard, phoneRoute('Marker save', (db, phone, req) => apps.createMarker(db, phone, body(req))));
router.delete(
  `${base}/map/markers/:id`,
  guard,
  phoneRoute('Marker delete', (db, phone, req) => apps.deleteMarker(db, phone, req.params.id))
);
router.get(`${base}/map/position`, guard, phoneRoute('Position', (db, phone) => apps.position(db, phone)));

router.get(`${base}/calendar`, guard, phoneRoute('Calendar', (db, phone, req) => apps.events(db, phone, req.query)));
router.post(`${base}/calendar`, guard, phoneRoute('Event save', (db, phone, req) => apps.createEvent(db, phone, body(req))));
router.put(
  `${base}/calendar/:id`,
  guard,
  phoneRoute('Event change', (db, phone, req) => apps.updateEvent(db, phone, req.params.id, body(req)))
);
router.delete(
  `${base}/calendar/:id`,
  guard,
  phoneRoute('Event delete', (db, phone, req) => apps.deleteEvent(db, phone, req.params.id))
);

// Weazel News and CityWarn (part 7a). Permissions come from the signed-in account.
const who = (req) => ({ account: req.account, ownerDiscordIds: getAuthConfig().ownerDiscordIds });
const publishLimit = createRateLimiter({ windowMs: 60000, maxRequests: 10, name: 'publish' });

router.get(`${base}/news/context`, guard, phoneRoute('News context', (db, phone, req) => city.newsContext(db, phone, who(req))));
router.get(`${base}/news/manage`, guard, phoneRoute('News drafts', (db, phone, req) => city.newsManage(db, phone, who(req), req.query)));
router.get(`${base}/news`, guard, phoneRoute('News', (db, phone, req) => city.newsList(db, phone, who(req), req.query)));
router.get(`${base}/news/:id`, guard, phoneRoute('Article', (db, phone, req) => city.newsGet(db, phone, who(req), req.params.id)));
router.post(
  `${base}/news`,
  guard,
  publishLimit,
  phoneRoute('Article save', (db, phone, req) => city.newsCreate(db, phone, who(req), body(req)))
);
router.put(
  `${base}/news/:id`,
  guard,
  phoneRoute('Article change', (db, phone, req) => city.newsUpdate(db, phone, who(req), req.params.id, body(req)))
);
router.delete(
  `${base}/news/:id`,
  guard,
  phoneRoute('Article delete', (db, phone, req) => city.newsDelete(db, phone, who(req), req.params.id, body(req)))
);

router.get(`${base}/alerts`, guard, phoneRoute('Alerts', (db, phone, req) => city.alerts(db, phone, who(req))));
router.post(
  `${base}/alerts`,
  guard,
  publishLimit,
  phoneRoute('Alert publish', (db, phone, req) => city.alertPublish(db, phone, who(req), body(req)))
);
router.post(
  `${base}/alerts/:id/updates`,
  guard,
  publishLimit,
  phoneRoute('Alert update', (db, phone, req) => city.alertUpdate(db, phone, who(req), req.params.id, body(req)))
);
router.post(
  `${base}/alerts/:id/resolve`,
  guard,
  phoneRoute('Alert resolve', (db, phone, req) => city.alertResolve(db, phone, who(req), req.params.id, body(req)))
);

// ---------------- CityMarkt and LocalPages (adverts, 7 days)
const socialLimit = createRateLimiter({ windowMs: 60000, maxRequests: 60, name: 'social' });
// Likes are tapped often, so they do not share the posting limit.
const advertLimit = (method, path) => (path.endsWith('/like') ? [socialLimit] : method === 'post' || method === 'put' ? [publishLimit] : []);
const advertRoute = (method, path, label, action) =>
  router[method](`${base}${path}`, guard, ...advertLimit(method, path), phoneRoute(label, (db, phone, req) => action(db, phone, who(req), req)));
for (const [path, app] of [['/market', 'citymarkt'], ['/pages', 'localpages']]) {
  advertRoute('get', `${path}/profile`, 'Advert profile', (db, phone, me) => ads.profile(db, phone, me, app));
  advertRoute('put', `${path}/profile`, 'Advert profile save', (db, phone, me, req) => ads.saveProfile(db, phone, me, app, body(req)));
}
advertRoute('get', '/market', 'Listings', (db, phone, me, req) => ads.listings(db, phone, me, req.query));
advertRoute('post', '/market', 'Listing save', (db, phone, me, req) => ads.createListing(db, phone, me, body(req)));
advertRoute('get', '/market/own', 'Own listings', (db, phone, me) => ads.ownListings(db, phone, me));
advertRoute('get', '/market/:id', 'Listing', (db, phone, me, req) => ads.listing(db, phone, me, req.params.id));
advertRoute('put', '/market/:id', 'Listing change', (db, phone, me, req) => ads.updateListing(db, phone, me, req.params.id, body(req)));
advertRoute('delete', '/market/:id', 'Listing delete', (db, phone, me, req) => ads.deleteListing(db, phone, me, req.params.id));
advertRoute('get', '/pages', 'Posts', (db, phone, me, req) => ads.posts(db, phone, me, req.query));
advertRoute('post', '/pages', 'Post save', (db, phone, me, req) => ads.createPost(db, phone, me, body(req)));
advertRoute('post', '/pages/share-listing', 'Listing share', (db, phone, me, req) => ads.shareListing(db, phone, me, body(req)));
advertRoute('get', '/pages/own', 'Own posts', (db, phone, me) => ads.ownPosts(db, phone, me));
advertRoute('get', '/pages/:id', 'Post', (db, phone, me, req) => ads.post(db, phone, me, req.params.id));
advertRoute('put', '/pages/:id/like', 'Post like', (db, phone, me, req) => ads.likePost(db, phone, me, req.params.id, body(req)));
advertRoute('delete', '/pages/:id', 'Post delete', (db, phone, me, req) => ads.deletePost(db, phone, me, req.params.id));

// ---------------- CrewLink
const crewRoute = (method, path, label, action) =>
  router[method](`${base}/crew${path}`, guard, ...(method === 'post' ? [publishLimit] : []), phoneRoute(label, (db, phone, req) => action(db, phone, who(req), req)));
crewRoute('get', '', 'CrewLink', (db, phone, me, req) => crew.overview(db, phone, me, req.query));
crewRoute('put', '/profile', 'CrewLink profile', (db, phone, me, req) => crew.profile(db, phone, me, body(req)));
crewRoute('put', '/sharing', 'CrewLink sharing', (db, phone, me, req) => crew.setSharing(db, phone, me, body(req)));
crewRoute('get', '/nearby', 'CrewLink nearby', (db, phone, me) => crew.nearby(db, phone, me));
crewRoute('post', '/join', 'CrewLink join', (db, phone, me, req) => crew.joinByCode(db, phone, me, body(req)));
crewRoute('post', '/groups', 'CrewLink create', (db, phone, me, req) => crew.create(db, phone, me, body(req)));
const group = (req) => req.params.groupId;
crewRoute('put', '/groups/:groupId', 'CrewLink rename', (db, phone, me, req) => crew.rename(db, phone, me, group(req), body(req)));
crewRoute('delete', '/groups/:groupId', 'CrewLink delete', (db, phone, me, req) => crew.remove(db, phone, me, group(req)));
crewRoute('get', '/groups/:groupId/live', 'CrewLink live', (db, phone, me, req) => crew.live(db, phone, me, group(req)));
crewRoute('post', '/groups/:groupId/code', 'CrewLink code', (db, phone, me, req) => crew.rotateCode(db, phone, me, group(req)));
crewRoute('post', '/groups/:groupId/invites', 'CrewLink invite', (db, phone, me, req) => crew.invite(db, phone, me, group(req), body(req)));
crewRoute('post', '/groups/:groupId/answer', 'CrewLink answer', (db, phone, me, req) => crew.answerInvite(db, phone, me, group(req), body(req)));
crewRoute('put', '/groups/:groupId/members/:citizen', 'CrewLink role', (db, phone, me, req) => crew.setRole(db, phone, me, group(req), req.params.citizen, body(req)));
crewRoute('delete', '/groups/:groupId/members/:citizen', 'CrewLink remove', (db, phone, me, req) => crew.removeMember(db, phone, me, group(req), req.params.citizen));
crewRoute('post', '/groups/:groupId/owner', 'CrewLink owner', (db, phone, me, req) => crew.transfer(db, phone, me, group(req), body(req)));
crewRoute('post', '/groups/:groupId/leave', 'CrewLink leave', (db, phone, me, req) => crew.leave(db, phone, me, group(req)));
crewRoute('post', '/groups/:groupId/pings', 'CrewLink ping', (db, phone, me, req) => crew.addPing(db, phone, me, group(req), body(req)));
crewRoute('delete', '/groups/:groupId/pings/:pingId', 'CrewLink ping delete', (db, phone, me, req) => crew.removePing(db, phone, me, group(req), req.params.pingId));

// ---------------- Companies
const companyRoute = (method, path, label, action) =>
  router[method](`${base}/companies${path}`, guard, ...(method === 'post' ? [sendLimit] : []), phoneRoute(label, (db, phone, req) => action(db, phone, who(req), req)));
companyRoute('get', '', 'Companies', (db, phone, me) => companies.list(db, phone, me));
companyRoute('get', '/work', 'Company work', (db, phone, me) => companies.context(db, phone, me));
companyRoute('get', '/work/queue', 'Company queue', (db, phone, me, req) => companies.queue(db, phone, me, req.query));
companyRoute('get', '/work/members', 'Company members', (db, phone, me) => companies.members(db, phone, me));
companyRoute('get', '/requests', 'My requests', (db, phone, me, req) => companies.myRequests(db, phone, me, req.query));
companyRoute('post', '/requests', 'Request save', (db, phone, me, req) => companies.create(db, phone, me, body(req)));
companyRoute('get', '/requests/:id', 'Request', (db, phone, me, req) => companies.request(db, phone, me, req.params.id));
companyRoute('get', '/requests/:id/number', 'Request number', (db, phone, me, req) => companies.callNumber(db, phone, me, req.params.id));
companyRoute('post', '/requests/:id/:action', 'Request change', (db, phone, me, req) => companies.act(db, phone, me, req.params.id, req.params.action, body(req)));
companyRoute('get', '/:companyId', 'Company', (db, phone, me, req) => companies.get(db, phone, me, req.params.companyId));
companyRoute('put', '/:companyId', 'Company save', (db, phone, me, req) => companies.update(db, phone, me, req.params.companyId, body(req)));

// ---------------- App accounts (Mail, Picstagram, Feather, DarkChat)
const loginLimit = createRateLimiter({ windowMs: 60000, maxRequests: 10, name: 'app-login' });
const appRoute = (method, path, label, action, limit) =>
  router[method](`${base}${path}`, guard, ...(limit ? [limit] : []), phoneRoute(label, (db, phone, req) => action(db, phone, who(req), req)));
appRoute('get', '/apps/:app/session', 'App session', (db, phone, me, req) => appAccounts.session(db, phone, me, req.params.app));
for (const action of ['register', 'login', 'resetPassword']) {
  const path = action === 'resetPassword' ? 'password' : action;
  appRoute('post', `/apps/:app/${path}`, `App ${path}`, (db, phone, me, req) => appAccounts[action](db, phone, me, req.params.app, body(req)), loginLimit);
}
appRoute('post', '/apps/:app/logout', 'App logout', (db, phone, me, req) => appAccounts.logout(db, phone, me, req.params.app));
appRoute('put', '/apps/:app/profile', 'App profile', (db, phone, me, req) => appAccounts.updateProfile(db, phone, me, req.params.app, body(req)));

// ---------------- DarkChat
appRoute('get', '/darkchat', 'DarkChat', (db, phone, me) => darkChat.conversations(db, phone, me));
appRoute('post', '/darkchat', 'DarkChat start', (db, phone, me, req) => darkChat.start(db, phone, me, body(req)), sendLimit);
appRoute('put', '/darkchat/block', 'DarkChat block', (db, phone, me, req) => darkChat.block(db, phone, me, body(req)));
appRoute('get', '/darkchat/:id', 'DarkChat thread', (db, phone, me, req) => darkChat.thread(db, phone, me, req.params.id, req.query.before));
appRoute('post', '/darkchat/:id', 'DarkChat send', (db, phone, me, req) => darkChat.send(db, phone, me, req.params.id, body(req)), sendLimit);

// ---------------- Picstagram and Feather
for (const app of ['picstagram', 'feather']) {
  const s = social[app];
  const get = (path, label, run) => appRoute('get', `/${app}${path}`, `${app} ${label}`, (db, phone, me, req) => run(db, phone, me, req));
  const write = (method, path, label, run) => appRoute(method, `/${app}${path}`, `${app} ${label}`, (db, phone, me, req) => run(db, phone, me, req), socialLimit);
  get('/feed', 'feed', (db, phone, me, req) => s.feed(db, phone, me, req.query));
  get('/explore', 'explore', (db, phone, me, req) => s.explore(db, phone, me, req.query));
  get('/saved', 'saved', (db, phone, me) => s.saved(db, phone, me));
  get('/profile', 'own profile', (db, phone, me, req) => s.profile(db, phone, me, null, req.query));
  get('/profile/:username', 'profile', (db, phone, me, req) => s.profile(db, phone, me, req.params.username, req.query));
  get('/stories', 'stories', (db, phone, me) => s.stories(db, phone, me));
  get('/connections', 'connections', (db, phone, me, req) => s.connections(db, phone, me, req.query));
  get('/activities', 'activities', (db, phone, me) => s.activities(db, phone, me));
  get('/posts/:id', 'post', (db, phone, me, req) => s.thread(db, phone, me, req.params.id));
  get('/posts/:id/viewers', 'viewers', (db, phone, me, req) => s.viewers(db, phone, me, req.params.id));
  write('post', '/posts', 'publish', (db, phone, me, req) => s.publish(db, phone, me, body(req)));
  write('put', '/posts/:id/react', 'react', (db, phone, me, req) => s.react(db, phone, me, req.params.id, body(req)));
  write('put', '/posts/:id/status', 'post status', (db, phone, me, req) => s.setStatus(db, phone, me, req.params.id, body(req)));
  write('delete', '/posts/:id', 'post delete', (db, phone, me, req) => s.remove(db, phone, me, req.params.id));
  write('put', '/follow', 'follow', (db, phone, me, req) => s.follow(db, phone, me, body(req)));
  write('put', '/follow/respond', 'follow answer', (db, phone, me, req) => s.respondFollow(db, phone, me, body(req)));
  write('delete', '/followers/:username', 'follower remove', (db, phone, me, req) => s.removeFollower(db, phone, me, req.params.username));
  write('put', '/block', 'block', (db, phone, me, req) => s.block(db, phone, me, body(req)));
  write('put', '/activities/read', 'activities read', (db, phone, me) => s.markActivities(db, phone, me));
}

// ---------------- Mail
appRoute('get', '/mail', 'Mail', (db, phone, me, req) => mail.list(db, phone, me, req.query));
appRoute('post', '/mail/drafts', 'Mail draft', (db, phone, me, req) => mail.saveDraft(db, phone, me, body(req)), socialLimit);
appRoute('post', '/mail/send', 'Mail send', (db, phone, me, req) => mail.send(db, phone, me, body(req)), sendLimit);
appRoute('post', '/mail/move', 'Mail move', (db, phone, me, req) => mail.move(db, phone, me, body(req)));
appRoute('post', '/mail/delete', 'Mail delete', (db, phone, me, req) => mail.remove(db, phone, me, body(req)));
appRoute('post', '/mail/mailboxes', 'Mail folder', (db, phone, me, req) => mail.saveMailbox(db, phone, me, body(req)), socialLimit);
appRoute('delete', '/mail/mailboxes/:id', 'Mail folder delete', (db, phone, me, req) => mail.deleteMailbox(db, phone, me, req.params.id));
appRoute('get', '/mail/messages/:id', 'Mail read', (db, phone, me, req) => mail.get(db, phone, me, req.params.id));

// ---------------- Reports (players report, staff decide)
appRoute('post', '/reports', 'Report', (db, phone, me, req) => reports.create(db, phone, me, body(req)), publishLimit);
appRoute('get', '/reports', 'Open reports', (db, phone, me) => reports.list(db, phone, me));
appRoute('post', '/reports/:id', 'Report decision', (db, phone, me, req) => reports.resolve(db, phone, me, req.params.id, body(req)));

module.exports = router;
