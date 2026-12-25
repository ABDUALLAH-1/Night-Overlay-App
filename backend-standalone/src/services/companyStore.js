// ============================================================
// Night Town API - Companies (docs/PHONE.md, part 7b)
// The companies are the existing jobs. A job's manager (a boss grade) edits
// its page; a job without one is edited by any member. A service request goes
// to the members on duty and waits in the job's queue when there are none.
// ============================================================

const crypto = require('node:crypto');
const logger = require('../logger');
const { usable } = require('./cityApps');
const mediaStore = require('./mediaStore');
const erlcService = require('./erlcService');
const livekitService = require('./livekitService');
const { players } = require('./dispatch');
const { currentConfig } = require('./permissions/store');
const { jobRemoved } = require('./permissions/engine');

const PROFILES = 'company_profiles';
const REQUESTS = 'company_requests';
const COMPANIES = ['police', 'sheriff', 'ems', 'dot', 'bank', 'la_mesa', 'lawyer'];
const AVAILABILITY = ['available', 'busy', 'closed'];
const OPEN = ['new', 'assigned', 'in_progress', 'waiting_customer'];
const DONE = ['completed', 'cancelled'];
const WORK_STATUSES = ['in_progress', 'waiting_customer', 'completed', 'cancelled'];
const MAX_OPEN = 5; // open requests one character can have
const MAX_MESSAGES = 50;
const PAGE = 30;

const ok = (body) => ({ status: 200, body: { success: true, ...body } });
const fail = (status, error, message) => ({ status, body: { success: false, error, message } });
const invalid = (message) => fail(400, 'invalid_request', message);
const DENIED = () => fail(403, 'not_authorized', 'Your job does not allow this.');
const NO_COMPANY = () => fail(404, 'company_not_found', 'No such company.');
const NO_REQUEST = () => fail(404, 'request_not_found', 'No such request.');
const CONFLICT = () => fail(409, 'revision_conflict', 'This changed elsewhere; reload it first.');

let liveData = erlcService.fetchLiveServerData;
let hint = (citizenId) => livekitService.sendHint('night-town-main', `citizen-${citizenId}`, 'phone', { type: 'companies' });
/** Tests only: stand-ins for ER:LC and the push channel. */
const setLiveData = (fake) => { liveData = fake || erlcService.fetchLiveServerData; };
const setHint = (fake) => { hint = fake; };

const newId = (prefix) => `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
const line = (value, max) => (typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max) : '');
const text = (value, max) =>
  typeof value === 'string' ? value.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim().slice(0, max) : '';
const ms = (date) => (date ? new Date(date).getTime() : null);

const ping = (citizenIds) => {
  for (const citizenId of new Set(citizenIds)) {
    Promise.resolve()
      .then(() => hint(citizenId))
      .catch((err) => logger.warn('[Companies] Push failed', { error: err.message }));
  }
};

const jobDef = (jobId) => (COMPANIES.includes(jobId) ? (currentConfig().jobs || []).find((j) => j.jobId === jobId) : null);

/** The company the caller works for, with whether they manage it; or null. */
function work(me) {
  const jobId = me.job?.name;
  const def = jobDef(jobId);
  if (!def || jobRemoved(me.account, me.job)) return null;
  const grades = def.grades || [];
  const manager = !grades.some((g) => g.isBoss) || Boolean(grades.find((g) => g.grade === Number(me.job.grade))?.isBoss);
  return { def, companyId: jobId, manager };
}

/** Members of a job who are in the server as that character, on the job's team if it has one. */
async function onDuty(db, def) {
  const [data, staff] = await Promise.all([
    liveData(),
    db.collection('characters').find({ 'job.name': def.jobId }, { projection: { citizenId: 1, robloxId: 1 } }).toArray(),
  ]);
  const teams = new Map();
  for (const entry of data?.players || []) {
    const robloxId = typeof entry?.Player === 'string' ? entry.Player.split(':')[1]?.trim() : '';
    if (robloxId) teams.set(robloxId, entry.Team);
  }
  const accounts = await db
    .collection('accounts')
    .find({ 'roblox.id': { $in: staff.map((c) => String(c.robloxId)) } }, { projection: { roblox: 1, activeCitizenId: 1 } })
    .toArray();
  const playing = new Map(accounts.map((a) => [String(a.roblox.id), a.activeCitizenId]));
  return staff
    .filter((c) => {
      const team = teams.get(String(c.robloxId));
      return teams.has(String(c.robloxId)) && playing.get(String(c.robloxId)) === c.citizenId && (def.erlcTeam === 'Civilian' || team === def.erlcTeam);
    })
    .map((c) => c.citizenId);
}

// ------------------------------------------------------------ Pages

const companyView = (def, doc, me) => {
  const mine = work(me);
  const manager = Boolean(mine?.manager && mine.companyId === def.jobId);
  return {
    id: def.jobId,
    name: def.label,
    nameAr: def.labelAr,
    categoryId: def.category,
    description: doc?.description || '',
    announcement: doc?.announcement || '',
    locationLabel: doc?.locationLabel || '',
    address: doc?.address || '',
    number: doc?.number || '',
    hours: doc?.hours || [],
    services: doc?.services || [],
    availability: doc?.availability || 'available',
    updatedAt: ms(doc?.updatedAt),
    canManage: manager,
  };
};

async function list(db, phone, me) {
  const docs = await db.collection(PROFILES).find({ companyId: { $in: COMPANIES } }).toArray();
  const byId = new Map(docs.map((d) => [d.companyId, d]));
  return ok({ companies: COMPANIES.map(jobDef).filter(Boolean).map((def) => companyView(def, byId.get(def.jobId), me)) });
}

async function get(db, phone, me, companyId) {
  const def = jobDef(String(companyId));
  if (!def) return NO_COMPANY();
  return ok({ company: companyView(def, await db.collection(PROFILES).findOne({ companyId: def.jobId }), me) });
}

const hoursOf = (list) =>
  list.slice(0, 7).map((row) => ({
    day: Math.min(Math.max(Math.trunc(Number(row?.day)) || 0, 0), 6),
    opensAt: line(row?.opensAt, 5),
    closesAt: line(row?.closesAt, 5),
    isClosed: row?.isClosed === true,
  }));

const servicesOf = (list) =>
  list
    .slice(0, 20)
    .map((row) => ({
      id: /^svc_[0-9a-f]{16}$/.test(row?.id) ? row.id : newId('svc'),
      title: line(row?.title, 80),
      description: text(row?.description, 240),
      price: line(row?.price, 40),
    }))
    .filter((row) => row.title);

/** PUT: only the fields sent are changed. */
async function update(db, phone, me, companyId, input) {
  const mine = work(me);
  if (!mine || mine.companyId !== String(companyId) || !mine.manager) return DENIED();
  const set = {};
  const fields = { description: [text, 500], announcement: [text, 280], locationLabel: [line, 80], address: [line, 120], number: [line, 20] };
  for (const [key, [clean, max]] of Object.entries(fields)) if (typeof input?.[key] === 'string') set[key] = clean(input[key], max);
  if (Array.isArray(input?.hours)) set.hours = hoursOf(input.hours);
  if (Array.isArray(input?.services)) set.services = servicesOf(input.services);
  if (AVAILABILITY.includes(input?.availability)) set.availability = input.availability;
  if (!Object.keys(set).length) return invalid('Nothing to change.');
  await db
    .collection(PROFILES)
    .updateOne({ companyId: mine.companyId }, { $set: { ...set, updatedBy: me.ref, updatedAt: new Date() } }, { upsert: true });
  return get(db, phone, me, mine.companyId);
}

// ------------------------------------------------------------ Requests

/** 'customer', 'worker' or null: what this request is to the caller. */
const sideOf = (me, doc) => {
  if (doc.customer.citizenId === me.ref.citizenId) return 'customer';
  return work(me)?.companyId === doc.companyId ? 'worker' : null;
};

async function numberOf(db, citizenId) {
  const device = await db.collection('devices').findOne({ originalOwnerCitizenId: citizenId }, { projection: { phoneNumber: 1 } });
  return device?.phoneNumber || null;
}

function requestView(me, doc) {
  const side = sideOf(me, doc);
  const open = OPEN.includes(doc.status);
  const mine = work(me);
  const assigned = doc.assignee?.citizenId === me.ref.citizenId;
  return {
    id: doc.requestId,
    companyId: doc.companyId,
    companyName: jobDef(doc.companyId)?.label || doc.companyId,
    serviceId: doc.serviceId || null,
    subject: doc.subject,
    description: doc.description || '',
    images: (doc.mediaIds || []).map((mediaId) => ({ mediaId })),
    status: doc.status,
    customerName: doc.customer.name || '',
    assigneeName: doc.assignee?.name || null,
    messages: (doc.messages || []).map((m) => ({
      authorName: m.from.name || '',
      isMine: m.from.citizenId === me.ref.citizenId,
      body: m.text,
      createdAt: ms(m.createdAt),
    })),
    isMine: side === 'customer',
    canCancel: open && side === 'customer',
    canClaim: side === 'worker' && doc.status === 'new',
    canAssign: side === 'worker' && open && Boolean(mine.manager),
    canUpdateStatus: side === 'worker' && open && (assigned || mine.manager),
    canMessage: open && Boolean(side),
    revision: doc.revision,
    createdAt: ms(doc.createdAt),
    updatedAt: ms(doc.updatedAt || doc.createdAt),
  };
}

async function create(db, phone, me, input) {
  const def = jobDef(String(input?.companyId));
  if (!def) return NO_COMPANY();
  const subject = line(input.subject, 100);
  const description = text(input.description, 1200);
  if (!subject || !description) return invalid('Say what you need.');
  const open = await db.collection(REQUESTS).countDocuments({ 'customer.citizenId': me.ref.citizenId, status: { $in: OPEN } });
  if (open >= MAX_OPEN) return fail(409, 'request_limit', `At most ${MAX_OPEN} open requests.`);
  const profile = await db.collection(PROFILES).findOne({ companyId: def.jobId });
  if (profile?.availability === 'closed') return fail(409, 'company_closed', 'They are closed right now.');
  const serviceId = (profile?.services || []).find((s) => s.id === input.serviceId)?.id;
  const mediaIds = Array.isArray(input.mediaIds) ? [...new Set(input.mediaIds.map(String))] : [];
  if (mediaIds.length > 3) return invalid('At most 3 pictures.');
  for (const mediaId of mediaIds) {
    if ((await mediaStore.sendable(db, phone, mediaId))?.kind !== 'photo') return fail(400, 'invalid_image', 'Pick a photo from this phone.');
  }
  // The pictures are read by id, which only those who see the request learn.
  for (const mediaId of mediaIds) await mediaStore.publish(db, mediaId);
  // DOT drives to the customer, so their place in the server is kept.
  let place = {};
  if (def.jobId === 'dot') {
    const here = players(await liveData()).find((p) => p.robloxId === String(me.ref.robloxId));
    if (here?.coords) place = { coords: here.coords, street: here.street, postal: here.postal };
  }
  const at = new Date();
  const doc = {
    ...place,
    requestId: newId('req'), companyId: def.jobId, ...(serviceId ? { serviceId } : {}), subject, description, mediaIds,
    customer: me.ref, status: 'new', messages: [], revision: 1, createdAt: at, updatedAt: at,
  };
  await db.collection(REQUESTS).insertOne({ ...doc });
  ping(await onDuty(db, def));
  return ok({ request: requestView(me, doc) });
}

async function myRequests(db, phone, me, { list: which } = {}) {
  const docs = await db
    .collection(REQUESTS)
    .find({ 'customer.citizenId': me.ref.citizenId, status: { $in: which === 'closed' ? DONE : OPEN } })
    .sort({ createdAt: -1 })
    .limit(PAGE)
    .toArray();
  return ok({ requests: docs.map((doc) => requestView(me, doc)) });
}

/** The job's queue: new, mine or closed. */
async function queue(db, phone, me, { filter } = {}) {
  const mine = work(me);
  if (!mine) return DENIED();
  const which =
    filter === 'mine'
      ? { status: { $in: OPEN }, 'assignee.citizenId': me.ref.citizenId }
      : filter === 'closed' ? { status: { $in: DONE } } : filter === 'open' ? { status: { $in: OPEN } } : { status: 'new' };
  const docs = await db.collection(REQUESTS).find({ companyId: mine.companyId, ...which }).sort({ createdAt: -1 }).limit(PAGE).toArray();
  return ok({ requests: docs.map((doc) => requestView(me, doc)) });
}

async function context(db, phone, me) {
  const mine = work(me);
  if (!mine) return ok({ context: { authorized: false } });
  const newCount = await db.collection(REQUESTS).countDocuments({ companyId: mine.companyId, status: 'new' });
  return ok({
    context: {
      authorized: true,
      companyId: mine.companyId,
      companyName: mine.def.label,
      canManage: mine.manager,
      onDuty: (await onDuty(db, mine.def)).includes(me.ref.citizenId),
      newCount,
    },
  });
}

async function members(db, phone, me) {
  const mine = work(me);
  if (!mine) return DENIED();
  const [staff, duty] = await Promise.all([
    db.collection('characters').find({ 'job.name': mine.companyId }, { projection: { citizenId: 1, name: 1, firstName: 1, lastName: 1 } }).limit(200).toArray(),
    onDuty(db, mine.def),
  ]);
  return ok({
    members: staff.map((c) => ({
      id: c.citizenId,
      name: c.name || `${c.firstName || ''} ${c.lastName || ''}`.trim(),
      onDuty: duty.includes(c.citizenId),
    })),
  });
}

async function find(db, me, id) {
  const doc = await db.collection(REQUESTS).findOne({ requestId: String(id) });
  return doc && sideOf(me, doc) ? doc : null;
}

async function request(db, phone, me, id) {
  const doc = await find(db, me, id);
  return doc ? ok({ request: requestView(me, doc) }) : NO_REQUEST();
}

/** Writes against the revision the caller saw, then tells the other side. */
async function change(db, me, doc, revision, set) {
  const next = { ...set, revision: doc.revision + 1, updatedAt: new Date() };
  if (Number(revision) !== doc.revision) return CONFLICT();
  const written = await db.collection(REQUESTS).updateOne({ requestId: doc.requestId, revision: doc.revision }, { $set: next });
  if (!written.matchedCount) return CONFLICT();
  const after = { ...doc, ...next };
  ping([after.customer.citizenId, after.assignee?.citizenId].filter((id) => id && id !== me.ref.citizenId));
  return ok({ request: requestView(me, after) });
}

/** POST .../requests/:id/:action { revision, ... }: cancel, claim, assign, status, message. */
async function act(db, phone, me, id, action, input) {
  const doc = await find(db, me, id);
  if (!doc) return NO_REQUEST();
  const view = requestView(me, doc);
  const revision = input?.revision;
  if (action === 'cancel') return view.canCancel ? change(db, me, doc, revision, { status: 'cancelled' }) : DENIED();
  if (action === 'claim') return view.canClaim ? change(db, me, doc, revision, { status: 'assigned', assignee: me.ref }) : DENIED();
  if (action === 'assign') {
    if (!view.canAssign) return DENIED();
    const member = await db.collection('characters').findOne({ citizenId: String(input?.memberId), 'job.name': doc.companyId });
    if (!member) return fail(404, 'member_not_found', 'They do not work here.');
    const assignee = {
      robloxId: String(member.robloxId), citizenId: member.citizenId,
      name: line(member.name || `${member.firstName || ''} ${member.lastName || ''}`, 80),
    };
    const result = await change(db, me, doc, revision, { status: 'assigned', assignee });
    if (result.status === 200) ping([assignee.citizenId]);
    return result;
  }
  if (action === 'status') {
    if (!view.canUpdateStatus || !WORK_STATUSES.includes(input?.status)) return DENIED();
    return change(db, me, doc, revision, { status: input.status });
  }
  if (action === 'message') {
    const body = text(input?.body, 500);
    if (!view.canMessage) return DENIED();
    if (!body) return invalid('Write a message.');
    if ((doc.messages || []).length >= MAX_MESSAGES) return fail(409, 'message_limit', 'This request is full; call instead.');
    return change(db, me, doc, revision, { messages: [...(doc.messages || []), { from: me.ref, text: body, createdAt: new Date() }] });
  }
  return invalid('Unknown action.');
}

/** GET .../requests/:id/number: the other side's number, for the call button. */
async function callNumber(db, phone, me, id) {
  const doc = await find(db, me, id);
  if (!doc) return NO_REQUEST();
  if (!OPEN.includes(doc.status)) return DENIED();
  const other = sideOf(me, doc) === 'worker' ? doc.customer : doc.assignee;
  const number = other ? await numberOf(db, other.citizenId) : null;
  return number ? ok({ number }) : fail(404, 'number_not_found', 'There is no number to call yet.');
}

module.exports = {
  notify: ping,
  list: usable(list),
  get: usable(get),
  update: usable(update),
  create: usable(create),
  myRequests: usable(myRequests),
  queue: usable(queue),
  context: usable(context),
  members: usable(members),
  request: usable(request),
  act: usable(act),
  callNumber: usable(callNumber),
  setLiveData,
  setHint,
};
