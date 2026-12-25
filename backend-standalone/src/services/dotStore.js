// ============================================================
// Night Town API - DOT (docs/DEPARTMENTS.md, step 3)
// Tow and road work is the DOT company's requests plus in-game DOT calls.
// Impounds are the police's vehicle_impounds records.
// ============================================================

const { BOARD_MS, BOARD_SIZE } = require('./dispatch');
const { onDutyAs } = require('./departmentDuty');
const companies = require('./companyStore');
const impound = require('./mdtImpound');
const erlcService = require('./erlcService');

const REQUESTS = 'company_requests';
const CALLS = 'dispatch_calls';
const OPEN = ['new', 'assigned', 'in_progress', 'waiting_customer'];
const DOT = { jobId: 'dot', permission: 'dot.powers', team: 'DOT', label: 'DOT' };

let now = () => Date.now();
let liveData = erlcService.fetchLiveServerData;
/** Tests only: stand-ins for the clock and ER:LC. */
const setClock = (fake) => { now = fake || (() => Date.now()); };
const setLiveData = (fake) => { liveData = fake || erlcService.fetchLiveServerData; };

const ok = (body) => ({ status: 200, body: { success: true, ...body } });
const NOT_FOUND = () => ({ status: 404, body: { success: false, error: 'request_not_found', message: 'That request is no longer open.' } });
const duty = (db, caller) => onDutyAs(db, caller, DOT, liveData);
const ms = (date) => new Date(date).getTime();

const openCalls = () => ({ status: 'open', service: 'dot', createdAt: { $gte: new Date(now() - BOARD_MS) } });
const place = (doc) => ({ ...(doc.coords ? { coords: doc.coords } : {}), street: doc.street || '', postal: doc.postal || '' });

const requestItem = (doc, me) => ({
  id: doc.requestId,
  source: 'request',
  subject: doc.subject,
  description: doc.description || '',
  customer: doc.customer?.name || '',
  takenBy: doc.assignee ? [doc.assignee.name] : [],
  mine: doc.assignee?.citizenId === me.citizenId,
  time: ms(doc.createdAt),
  ...place(doc),
});

const callItem = (call, me) => ({
  id: call.callId,
  source: 'call',
  subject: call.title || '',
  description: call.message || '',
  customer: call.caller?.name || '',
  takenBy: (call.units || []).map((u) => u.name),
  mine: (call.units || []).some((u) => u.citizenId === me.citizenId),
  time: ms(call.createdAt),
  ...place(call),
});

/** GET .../requests: open tow and road work, newest first. */
async function listRequests(db, caller) {
  const { me, error } = await duty(db, caller);
  if (error) return error;
  const [requests, calls] = await Promise.all([
    db.collection(REQUESTS).find({ companyId: 'dot', status: { $in: OPEN } }).sort({ createdAt: -1 }).limit(BOARD_SIZE).toArray(),
    db.collection(CALLS).find(openCalls()).sort({ createdAt: -1 }).limit(BOARD_SIZE).toArray(),
  ]);
  const items = [...requests.map((d) => requestItem(d, me)), ...calls.map((c) => callItem(c, me))];
  return ok({ requests: items.sort((a, b) => b.time - a.time) });
}

/** 'take', 'drop' or 'close' one item; only its holder drops or closes it. */
async function work(db, caller, id, action) {
  const { me, error } = await duty(db, caller);
  if (error) return error;
  const at = new Date(now());
  const doc = await db.collection(REQUESTS).findOne({ requestId: String(id), companyId: 'dot', status: { $in: OPEN } });
  if (doc) {
    const held = doc.assignee?.citizenId;
    if (action === 'take' ? held && held !== me.citizenId : held !== me.citizenId) return NOT_FOUND();
    const update = {
      take: { $set: { status: 'assigned', assignee: me } },
      drop: { $set: { status: 'new' }, $unset: { assignee: '' } },
      close: { $set: { status: 'completed' } },
    }[action];
    const result = await db.collection(REQUESTS).updateOne(
      { requestId: doc.requestId, revision: doc.revision },
      { ...update, $set: { ...update.$set, revision: doc.revision + 1, updatedAt: at } }
    );
    if (!result.matchedCount) return NOT_FOUND();
    companies.notify([doc.customer.citizenId]);
    return ok();
  }
  const filter = { ...openCalls(), callId: String(id), ...(action === 'take' ? {} : { 'units.citizenId': me.citizenId }) };
  const update = {
    take: { $addToSet: { units: me }, $set: { updatedAt: at } },
    drop: { $pull: { units: { citizenId: me.citizenId } }, $set: { updatedAt: at } },
    close: { $set: { status: 'closed', closedBy: me, closedAt: at, updatedAt: at } },
  }[action];
  const result = await db.collection(CALLS).updateOne(filter, update);
  return result.matchedCount ? ok() : NOT_FOUND();
}

/** The impound screens and actions, for a DOT worker. */
const asWorker = (action) => async (db, caller, data = {}) => {
  const { character, error } = await duty(db, caller);
  return error || action(db, character, data);
};

module.exports = {
  listRequests,
  work,
  impoundConfig: asWorker(() => impound.getImpoundConfig()),
  impoundLot: asWorker((db) => impound.dotLot(db)),
  impoundHistory: asWorker((db, officer, data) => impound.getImpoundHistory(db, officer, data)),
  impoundVehicle: asWorker((db, officer, data) => impound.impoundVehicle(db, officer, { ...data, duration: 'immediate' })),
  releaseImpound: asWorker((db, officer, data) => impound.releaseByDot(db, officer, data)),
  setClock,
  setLiveData,
};
