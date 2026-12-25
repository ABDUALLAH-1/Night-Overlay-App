// ============================================================
// Night Town API - DOJ court (docs/DEPARTMENTS.md, step 5)
// Police send a report's suspect to court. A judge approves warrants, changes
// sentences and fines, and may sentence through the same jail system. The
// defendant picks a lawyer; a lawyer sees only their clients' cases.
// ============================================================

const crypto = require('node:crypto');
const jail = require('./jail');
const { jailed } = require('./giveRules');
const { ownedCharacter } = require('./characterData');
const { creditBank } = require('./moneyTransactions');
const { hasPermission, effectivePermissions, jobRemoved } = require('./permissions/engine');
const { currentConfig } = require('./permissions/store');
const { getAuthConfig } = require('../config');
const erlcService = require('./erlcService');
const logger = require('../logger');

const CASES = 'court_cases';
const WARRANTS = 'mdt_warrants';
const RECORDS = 'mdt_jail_records';
const FINES = 'fines';
const MAX_MONTHS = 1000;
const LIMIT = 50;
const MAX_VERDICTS = 50; // the schema's cap
const SWEEP_MS = 60_000;
/** How long a judge may be gone before waiting warrants go active. */
const GRACE_MS = 3 * 60_000;

let liveData = erlcService.fetchLiveServerData;
/** Tests only: a stand-in for ER:LC. */
const setLiveData = (fake) => { liveData = fake || erlcService.fetchLiveServerData; };

const ok = (body) => ({ status: 200, body: { success: true, ...body } });
const fail = (status, error, message) => ({ status, body: { success: false, error, message } });
const NOT_OWNED = () => fail(403, 'citizen_not_found', 'The requested citizen ID does not belong to this Roblox account.');
const NOT_JUDGE = () => fail(403, 'not_judge', 'Only a judge can do this.');
const NO_CASE = () => fail(404, 'case_not_found', 'No such case.');
const CLOSED = () => fail(409, 'case_closed', 'That case is closed.');
const OWN = () => fail(403, 'own_case', 'You cannot judge yourself.');

const text = (value, max) =>
  (typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max) : '');
const nameOf = (c) => text(c?.name || `${c?.firstName || ''} ${c?.lastName || ''}`, 80);
const person = (c) => ({ robloxId: String(c.robloxId), citizenId: String(c.citizenId), name: nameOf(c) });
const ms = (date) => (date ? new Date(date).getTime() : null);
const accountOf = (db, robloxId) => db.collection('accounts').findOne({ 'roblox.id': String(robloxId) });
const whole = (value) => (Number.isInteger(value) ? value : NaN);

/** True when the account may use `key` as this DOJ character. */
function dojAllowed(account, character, key) {
  if (character.job?.name !== 'doj' || jobRemoved(account, character.job)) return false;
  const perms = effectivePermissions(currentConfig(), { account, character, ownerDiscordIds: getAuthConfig().ownerDiscordIds });
  return hasPermission(perms, key);
}

/** Whether a judge is in the server right now, playing that character. */
async function judgeOnline(db) {
  const staff = await db.collection('characters').find({ 'job.name': 'doj' }).toArray();
  if (!staff.length) return false;
  const data = await liveData();
  const online = new Set((data?.players || []).map((e) => String(e?.Player || '').split(':')[1]?.trim()));
  for (const character of staff) {
    const robloxId = String(character.robloxId);
    if (!online.has(robloxId)) continue;
    const account = await accountOf(db, robloxId);
    if (account?.activeCitizenId === character.citizenId && dojAllowed(account, character, 'mdt.warrant.approve') && !(await jailed(db, robloxId))) return true;
  }
  return false;
}

let noJudgeSince = null;

/**
 * Police are not left waiting: once no judge has been in the server for
 * GRACE_MS, pending warrants become active. Returns how many did.
 */
async function sweepWarrants(db, now = Date.now()) {
  const pending = await db.collection(WARRANTS).find({ status: 'PENDING' }).toArray();
  if (!pending.length || (await judgeOnline(db))) {
    noJudgeSince = null;
    return 0;
  }
  noJudgeSince ??= now;
  if (now - noJudgeSince < GRACE_MS) return 0;
  let activated = 0;
  for (const { warrantId } of pending) {
    try {
      const result = await db.collection(WARRANTS).updateOne(
        { warrantId, status: 'PENDING' },
        { $set: { status: 'ACTIVE', updatedAt: new Date(now) } }
      );
      activated += result.matchedCount;
    } catch (err) {
      // One that is already active for the same report and citizen stays put.
      if (err.code !== 11000) throw err;
    }
  }
  return activated;
}

/** Runs the sweep every minute. Returns a stop function. */
function startWarrantSweep(getDb) {
  let busy = false;
  const timer = setInterval(async () => {
    const db = getDb();
    if (!db || busy) return;
    busy = true;
    try {
      await sweepWarrants(db);
    } catch (err) {
      logger.warn('[Court] Warrant sweep failed:', { error: err.message });
    }
    busy = false;
  }, SWEEP_MS);
  timer.unref?.();
  return () => clearInterval(timer);
}

/** Police side: POST /api/mdt/action `sendCaseToCourt`. */
async function sendCase(db, officer, { reportId, citizenId }) {
  const report = await db.collection('mdt_reports').findOne({ reportId: String(reportId ?? ''), status: { $ne: 'deleted' } });
  if (!report) return fail(404, 'report_not_found', 'Save the report before sending it to court.');
  const id = String(citizenId ?? '');
  const character = (report.suspects || []).some((s) => s.citizenId === id)
    ? await db.collection('characters').findOne({ citizenId: id })
    : null;
  if (!character) return fail(404, 'suspect_not_found', 'That citizen is not a suspect on this report.');
  const key = { reportId: report.reportId, 'defendant.citizenId': id, status: 'open' };
  const exists = () => fail(409, 'case_exists', 'This suspect already has an open case on this report.');
  if (await db.collection(CASES).findOne(key)) return exists();
  const caseId = `case_${crypto.randomBytes(8).toString('hex')}`;
  try {
    await db.collection(CASES).insertOne({
      caseId, reportId: report.reportId, defendant: person(character), sentBy: person(officer),
      status: 'open', verdicts: [], createdAt: new Date(),
    });
  } catch (err) {
    if (err.code === 11000) return exists();
    throw err;
  }
  return ok({ caseId, message: 'Sent to court.' });
}

/** The caller's character and whether it sits as a judge. */
async function who(db, { citizenId, robloxId }) {
  const character = await ownedCharacter(db, citizenId, robloxId);
  if (!character) return { error: NOT_OWNED() };
  const account = await accountOf(db, robloxId);
  const judge = account?.activeCitizenId === character.citizenId
    && dojAllowed(account, character, 'court.verdict') && !(await jailed(db, robloxId));
  const role = judge ? 'judge' : character.job?.name === 'lawyer' && !jobRemoved(account, character.job) ? 'lawyer' : 'citizen';
  return { character, role, robloxId: String(robloxId) };
}

/** Which cases this caller may see. */
const visible = ({ role, character }) => {
  if (role === 'judge') return {};
  const own = { 'defendant.citizenId': character.citizenId };
  return role === 'lawyer' ? { $or: [own, { 'lawyer.citizenId': character.citizenId }] } : own;
};

const caseView = (doc, title, me) => ({
  id: doc.caseId,
  reportId: doc.reportId,
  title: title || 'Case',
  status: doc.status,
  defendant: { citizenId: doc.defendant.citizenId, name: doc.defendant.name },
  lawyer: doc.lawyer ? { citizenId: doc.lawyer.citizenId, name: doc.lawyer.name } : null,
  sentBy: doc.sentBy?.name || '',
  isDefendant: doc.defendant.citizenId === me.character.citizenId,
  createdAt: ms(doc.createdAt),
});

async function getMe(db, caller) {
  const me = await who(db, caller);
  return me.error || ok({ role: me.role });
}

async function listCases(db, caller) {
  const me = await who(db, caller);
  if (me.error) return me.error;
  const docs = await db.collection(CASES).find(visible(me)).sort({ createdAt: -1 }).limit(LIMIT).toArray();
  const reports = await db.collection('mdt_reports').find({ reportId: { $in: docs.map((d) => d.reportId) } }, { projection: { reportId: 1, title: 1 } }).toArray();
  const titles = new Map(reports.map((r) => [r.reportId, r.title]));
  return ok({ role: me.role, cases: docs.map((d) => caseView(d, titles.get(d.reportId), me)) });
}

const findCase = async (db, me, caseId) => db.collection(CASES).findOne({ $and: [{ caseId: String(caseId) }, visible(me)] });
/** A sentence or fine belongs to the case when it names its report, or none. */
const ofCase = (doc, found) => !found.reportId || !doc.reportId || doc.reportId === found.reportId;

async function getCase(db, caller, caseId) {
  const me = await who(db, caller);
  if (me.error) return me.error;
  const found = await findCase(db, me, caseId);
  if (!found) return NO_CASE();
  const { citizenId } = found.defendant;
  const [report, records, fines] = await Promise.all([
    db.collection('mdt_reports').findOne({ reportId: found.reportId }),
    db.collection(RECORDS).find({ citizenId }).sort({ createdAt: -1 }).limit(LIMIT).toArray(),
    db.collection(FINES).find({ citizenId }).sort({ createdAt: -1 }).limit(LIMIT).toArray(),
  ]);
  const now = new Date();
  return ok({
    role: me.role,
    case: {
      ...caseView(found, report?.title, me),
      content: text(String(report?.content || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' '), 5000),
      charges: (report?.charges || []).filter((c) => c.citizenId === citizenId).map((c) => ({ charge: c.charge, count: c.count || 1, time: c.time || 0, fine: c.fine || 0 })),
      evidence: (report?.evidence || []).map((e) => ({ title: e.title, type: e.type, notes: e.notes || '', images: e.images || [] })),
      sentences: records.filter((r) => ofCase(r, found)).map((r) => ({
        id: r.recordId, months: r.months, source: r.source, releaseAt: ms(r.releaseAt),
        active: !r.releasedAt && r.releaseAt > now,
      })),
      fines: fines.filter((f) => ofCase(f, found)).map((f) => ({ id: f.fineId, amount: f.amount, reason: f.reason, status: f.status })),
      verdicts: (found.verdicts || []).map((v) => ({
        type: v.type, judge: v.judge?.name || '', months: v.months ?? null, amount: v.amount ?? null, note: v.note || '', createdAt: ms(v.createdAt),
      })),
    },
  });
}

async function listLawyers(db, caller) {
  const me = await who(db, caller);
  if (me.error) return me.error;
  const found = await db.collection('characters').find({ 'job.name': 'lawyer' }).limit(200).toArray();
  return ok({ lawyers: found.filter((c) => String(c.robloxId) !== me.robloxId).map((c) => ({ citizenId: c.citizenId, name: nameOf(c) })) });
}

/** The defendant, playing that character, picks or changes the lawyer. */
async function pickLawyer(db, caller, caseId, { lawyerId } = {}) {
  const me = await who(db, caller);
  if (me.error) return me.error;
  const found = await db.collection(CASES).findOne({ caseId: String(caseId), 'defendant.citizenId': me.character.citizenId });
  if (!found) return NO_CASE();
  if (found.status !== 'open') return CLOSED();
  const lawyer = await db.collection('characters').findOne({ citizenId: String(lawyerId), 'job.name': 'lawyer' });
  if (!lawyer || String(lawyer.robloxId) === me.robloxId) return fail(404, 'lawyer_not_found', 'Pick a lawyer from the list.');
  await db.collection(CASES).updateOne({ caseId: found.caseId }, { $set: { lawyer: person(lawyer), updatedAt: new Date() } });
  return ok();
}

/** A judge and an open case that is not about them. */
async function bench(db, caller, caseId) {
  const me = await who(db, caller);
  if (me.error) return { error: me.error };
  if (me.role !== 'judge') return { error: NOT_JUDGE() };
  const found = await db.collection(CASES).findOne({ caseId: String(caseId) });
  if (!found) return { error: NO_CASE() };
  if (found.status !== 'open') return { error: CLOSED() };
  if (found.defendant.robloxId === me.robloxId) return { error: OWN() };
  if ((found.verdicts || []).length >= MAX_VERDICTS) return { error: fail(409, 'case_full', 'This case has too many verdicts; close it.') };
  return { me, found, judge: person(me.character) };
}

const record = (db, found, judge, verdict) => {
  const now = new Date();
  return db.collection(CASES).updateOne({ caseId: found.caseId }, { $push: { verdicts: { ...verdict, judge, createdAt: now } }, $set: { updatedAt: now } });
};

async function sentence(db, caller, caseId, input = {}) {
  const { me, found, judge, error } = await bench(db, caller, caseId);
  if (error) return error;
  const months = whole(input.months);
  if (!(months >= 1 && months <= MAX_MONTHS)) return fail(400, 'invalid_input', `The sentence is a whole number from 1 to ${MAX_MONTHS} months.`);
  const citizen = await db.collection('characters').findOne({ citizenId: found.defendant.citizenId });
  if (!citizen) return fail(404, 'citizen_not_found', 'That citizen no longer exists.');
  // A sentence jails the whole account, so every character's bench rank counts.
  const theirs = await db.collection('characters').find({ robloxId: String(citizen.robloxId), 'job.name': 'doj' }).toArray();
  const account = await accountOf(db, me.robloxId);
  const owner = getAuthConfig().ownerDiscordIds.includes(String(account?.discord?.id));
  if (!owner && theirs.some((c) => Number(c.job.grade) >= Number(me.character.job.grade))) {
    return fail(403, 'rank_too_high', 'Your rank does not allow jailing this person.');
  }
  const stored = await jail.sentence(db, { citizen, months, reportId: found.reportId, officer: judge, source: 'court', caseId: found.caseId });
  await record(db, found, judge, { type: 'sentence', months, jailRecordId: stored.recordId, note: text(input.note, 500) });
  return ok({ recordId: stored.recordId });
}

/** Shortens a running sentence; 0 months cancels it. */
async function changeSentence(db, caller, caseId, recordId, input = {}) {
  const { found, judge, error } = await bench(db, caller, caseId);
  if (error) return error;
  const current = await db.collection(RECORDS).findOne({ recordId: String(recordId), citizenId: found.defendant.citizenId });
  if (!current || !ofCase(current, found)) return fail(404, 'sentence_not_found', 'No such sentence on this case.');
  const months = whole(input.months);
  if (!(months >= 0 && months < current.months)) return fail(400, 'invalid_input', 'A judge can only reduce or cancel a sentence.');
  if (!(await jail.revise(db, current.recordId, months, { revisedBy: judge, caseId: found.caseId }))) {
    return fail(409, 'sentence_ended', 'That sentence has already ended.');
  }
  await record(db, found, judge, { type: months ? 'jail_reduced' : 'jail_cancelled', months, jailRecordId: current.recordId, note: text(input.note, 500) });
  return ok();
}

/** Lowers a fine, or cancels it with 0; money already paid comes back. */
async function changeFine(db, caller, caseId, fineId, input = {}) {
  const { found, judge, error } = await bench(db, caller, caseId);
  if (error) return error;
  const fine = await db.collection(FINES).findOne({ fineId: String(fineId), citizenId: found.defendant.citizenId });
  if (!fine || fine.status === 'void' || !ofCase(fine, found)) return fail(404, 'fine_not_found', 'No such fine on this case.');
  if (fine.status === 'paying') return fail(409, 'busy', 'That fine is being paid; try again.');
  const amount = whole(input.amount);
  if (!(amount >= 0 && amount < fine.amount)) return fail(400, 'invalid_amount', 'A judge can only reduce or cancel a fine.');
  const refund = fine.status === 'paid' ? fine.amount - amount : 0;
  const now = new Date();
  // Claimed on the amount and status read, so the difference is refunded once.
  const claimed = await db.collection(FINES).findOneAndUpdate(
    { fineId: fine.fineId, status: fine.status, amount: fine.amount },
    {
      $set: {
        ...(amount ? { amount } : { status: 'void' }),
        originalAmount: fine.originalAmount ?? fine.amount,
        revisedBy: judge, revisedAt: now, caseId: found.caseId, updatedAt: now,
        ...(refund ? { refundedAmount: (fine.refundedAmount || 0) + refund, refundedAt: now } : {}),
      },
    },
    { returnDocument: 'after' }
  );
  if (!claimed) return fail(409, 'busy', 'That fine just changed; try again.');
  let refunded = 0;
  if (refund && fine.robloxId) {
    const paid = await creditBank(db, { citizenId: fine.citizenId, robloxId: fine.robloxId }, refund, `Fine refund: ${fine.reason}`, { from: 'COURT', kind: 'refund' });
    if (paid) refunded = refund;
  }
  await record(db, found, judge, { type: amount ? 'fine_reduced' : 'fine_cancelled', amount, fineId: fine.fineId, note: text(input.note, 500) });
  return ok({ refunded });
}

async function closeCase(db, caller, caseId) {
  const me = await who(db, caller);
  if (me.error) return me.error;
  if (me.role !== 'judge') return NOT_JUDGE();
  const found = await db.collection(CASES).findOne({ caseId: String(caseId) });
  if (!found) return NO_CASE();
  if (found.status !== 'open') return CLOSED();
  if (found.defendant.robloxId === me.robloxId) return OWN();
  const now = new Date();
  await db.collection(CASES).updateOne({ caseId: found.caseId }, { $set: { status: 'closed', closedBy: person(me.character), closedAt: now, updatedAt: now } });
  return ok();
}

/** Warrants waiting for a judge. */
async function pendingWarrants(db, caller) {
  const me = await who(db, caller);
  if (me.error) return me.error;
  if (me.role !== 'judge') return NOT_JUDGE();
  const docs = await db.collection(WARRANTS).find({ status: 'PENDING' }).sort({ createdAt: -1 }).limit(LIMIT).toArray();
  return ok({
    warrants: docs.map((w) => ({ id: w.warrantId, citizenId: w.citizenId, name: w.name, reportId: w.reportId, requestedBy: w.createdBy?.name || '', createdAt: ms(w.createdAt) })),
  });
}

async function decideWarrant(db, caller, warrantId, { approve } = {}) {
  const me = await who(db, caller);
  if (me.error) return me.error;
  if (me.role !== 'judge') return NOT_JUDGE();
  if (typeof approve !== 'boolean') return fail(400, 'invalid_input', 'Say whether to approve.');
  const warrant = await db.collection(WARRANTS).findOne({ warrantId: String(warrantId), status: 'PENDING' });
  if (!warrant) return fail(404, 'warrant_not_found', 'That warrant is no longer waiting.');
  const subject = await db.collection('characters').findOne({ citizenId: warrant.citizenId });
  if (String(subject?.robloxId) === me.robloxId) return OWN();
  const now = new Date();
  const judge = person(me.character);
  const result = await db.collection(WARRANTS).updateOne(
    { warrantId: warrant.warrantId, status: 'PENDING' },
    { $set: approve ? { status: 'ACTIVE', approvedBy: judge, approvedAt: now, updatedAt: now } : { status: 'REJECTED', rejectedBy: judge, rejectedAt: now, updatedAt: now } }
  );
  return result.matchedCount ? ok() : fail(404, 'warrant_not_found', 'That warrant is no longer waiting.');
}

module.exports = {
  judgeOnline, sendCase, getMe, listCases, getCase, listLawyers, pickLawyer, sentence, changeSentence, changeFine,
  closeCase, pendingWarrants, decideWarrant, sweepWarrants, startWarrantSweep, setLiveData,
};
