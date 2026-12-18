// ============================================================
// Night Town API - Fines (citations)
// Officers issue fines through the MDT; the fined player pays them through
// the money transaction route. The amount always comes from the stored fine,
// and a fine is claimed before the bank is debited, so it is paid only once.
// ============================================================

const crypto = require('node:crypto');

const FINES = 'fines';
const MAX_FINE = 1_000_000;
const MAX_REASON = 200;
const DEFAULT_DEPARTMENT = 'Liberty County Police Department';
const FINE_STATUSES = ['unpaid', 'paying', 'paid', 'void'];

const fail = (status, error, message) => ({ status, body: { success: false, error, message } });

function newFineId() {
  return `fine_${crypto.randomBytes(6).toString('hex')}`;
}

function cleanText(value, max) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
}

function officerSummary(officer) {
  return {
    robloxId: String(officer.robloxId),
    citizenId: String(officer.citizenId),
    name: officer.name || `${officer.firstName || ''} ${officer.lastName || ''}`.trim() || 'Officer',
  };
}

function departmentOf(officer) {
  const label = officer?.job && typeof officer.job === 'object' ? officer.job.label : '';
  return cleanText(label, 80) || DEFAULT_DEPARTMENT;
}

/** The shape the desktop client and the phone banking app read. */
function toClientFine(doc) {
  return {
    id: doc.fineId,
    amount: doc.amount,
    reason: doc.reason,
    officerName: doc.issuedBy?.name || 'Officer',
    department: doc.department,
    issuedAt: doc.createdAt instanceof Date ? doc.createdAt.toISOString() : String(doc.createdAt),
    paid: doc.status === 'paid',
    ...(doc.paidAt ? { paidAt: doc.paidAt instanceof Date ? doc.paidAt.toISOString() : String(doc.paidAt) } : {}),
    ...(doc.reportId ? { reportId: doc.reportId } : {}),
  };
}

/**
 * Issues a fine from `officer` (a police character document) to the citizen
 * named in `input`. Returns { status, body } for the route to send.
 */
async function issueFine(db, officer, input = {}) {
  const citizenId = cleanText(String(input.citizenId ?? ''), 12);
  if (!/^\d{1,9}$/.test(citizenId)) return fail(400, 'invalid_citizen', 'A citizen ID is required.');

  const raw = typeof input.amount === 'string' ? Number(input.amount) : input.amount;
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 1 || raw > MAX_FINE) {
    return fail(400, 'invalid_amount', `The fine must be a whole number from 1 to ${MAX_FINE}.`);
  }

  const reason = cleanText(input.reason, MAX_REASON) || 'Citation';
  const reportId = input.reportId == null || input.reportId === '' ? null : cleanText(String(input.reportId), 40) || null;

  const target = await db.collection('characters').findOne({ citizenId }, { projection: { citizenId: 1, robloxId: 1 } });
  if (!target) return fail(404, 'citizen_not_found', 'No citizen has that ID.');
  if (target.citizenId === String(officer.citizenId)) {
    return fail(400, 'self_fine', 'Officers cannot fine themselves.');
  }

  const now = new Date();
  const fine = {
    fineId: newFineId(),
    citizenId,
    robloxId: target.robloxId ? String(target.robloxId) : null,
    amount: raw,
    reason,
    reportId,
    department: departmentOf(officer),
    issuedBy: officerSummary(officer),
    status: 'unpaid',
    source: 'mdt',
    createdAt: now,
    updatedAt: now,
  };
  await db.collection(FINES).insertOne(fine);
  return { status: 200, body: { success: true, fine: toClientFine(fine) } };
}

async function listFines(db, citizenId) {
  const docs = await db
    .collection(FINES)
    .find({ citizenId: String(citizenId), status: { $ne: 'void' } })
    .sort({ createdAt: -1 })
    .limit(200)
    .toArray();
  return docs.map(toClientFine);
}

/**
 * Marks an unpaid fine of `citizenId` as being paid. Only one request can
 * claim it; the caller must settle the claim with releaseFine or completeFine.
 */
async function claimFine(db, citizenId, fineId) {
  if (typeof fineId !== 'string' || !/^fine_[a-z0-9]{1,40}$/i.test(fineId)) {
    return { error: fail(400, 'invalid_fine', 'A fine ID is required.') };
  }
  const fines = db.collection(FINES);
  const claimed = await fines.findOneAndUpdate(
    { fineId, citizenId, status: 'unpaid' },
    { $set: { status: 'paying', updatedAt: new Date() } },
    { returnDocument: 'after' }
  );
  if (claimed) return { fine: claimed };

  const existing = await fines.findOne({ fineId, citizenId });
  if (!existing || existing.status === 'void') return { error: fail(404, 'fine_not_found', 'Fine not found.') };
  return { error: fail(409, 'fine_already_paid', 'This fine has already been paid.') };
}

function releaseFine(db, fine) {
  return db.collection(FINES).updateOne(
    { _id: fine._id, status: 'paying' },
    { $set: { status: 'unpaid', updatedAt: new Date() } }
  );
}

async function completeFine(db, fine, paidByRobloxId) {
  const paidAt = new Date();
  await db.collection(FINES).updateOne(
    { _id: fine._id, status: 'paying' },
    { $set: { status: 'paid', paidAt, paidBy: String(paidByRobloxId), updatedAt: paidAt } }
  );
  return toClientFine({ ...fine, status: 'paid', paidAt });
}

module.exports = {
  FINES,
  FINE_STATUSES,
  MAX_FINE,
  issueFine,
  listFines,
  claimFine,
  releaseFine,
  completeFine,
  toClientFine,
};
