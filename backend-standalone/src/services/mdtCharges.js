// ============================================================
// Night Town API - MDT penal code and a citizen's charges
// The list starts empty; police bosses and staff fill it (docs/DATA-PLAN.md
// 6c). Deleting only deactivates a charge, and reports keep their own copy.
// ============================================================

const { bossedJobs } = require('./mdtRoster');

const CHARGES = 'mdt_charges';
const TYPES = ['felony', 'misdemeanor', 'infraction'];
const PAGE = 20;

const ok = (body) => ({ status: 200, body: { success: true, ...body } });
const fail = (status, error, message, extra = {}) => ({ status, body: { success: false, error, message, ...extra } });
const invalid = (message) => fail(400, 'invalid_input', message);
const NOT_EDITOR = fail(403, 'permission_required', 'Only police command or staff can edit the penal code.');
const NOT_FOUND = fail(404, 'charge_not_found', 'No charge has that code.');
const TAKEN = fail(409, 'code_taken', 'Another charge already uses that code.');

const text = (value, max) =>
  (typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '');
const officerOf = (o) => ({
  robloxId: String(o.robloxId),
  citizenId: String(o.citizenId),
  name: String(o.name || `${o.firstName || ''} ${o.lastName || ''}`).trim() || 'Officer',
});
const view = (c) => ({
  id: c.code,
  code: c.code,
  label: c.label,
  type: c.type,
  category: c.category || '',
  fine: c.fine,
  time: c.time,
  color: c.color || '#6b7280',
  description: c.description || '',
});

/** The stored fields of an add or edit form, or an error message. */
function fields(data) {
  const label = text(data.label, 120);
  const fine = Number(data.fine ?? 0);
  const time = Number(data.time ?? 0);
  if (!label) return { error: 'A name is required.' };
  if (!TYPES.includes(data.type)) return { error: 'Pick felony, misdemeanor or infraction.' };
  if (!Number.isInteger(fine) || fine < 0 || fine > 1_000_000) return { error: 'The fine is a whole number from 0 to 1000000.' };
  if (!Number.isInteger(time) || time < 0 || time > 1000) return { error: 'The sentence is a whole number from 0 to 1000 months.' };
  return {
    value: {
      label,
      type: data.type,
      category: text(data.category, 60),
      fine,
      time,
      color: /^#[0-9a-f]{6}$/i.test(data.color) ? data.color : '#6b7280',
      description: text(data.description, 500),
    },
  };
}

const activeCharges = (db) => db.collection(CHARGES).find({ active: true }).sort({ code: 1 }).limit(1000).toArray();

/** A bare array: the Charges page and the report editor read it directly. */
async function getCharges(db) {
  return { status: 200, body: (await activeCharges(db)).map(view) };
}

async function getChargeCategories(db) {
  const names = (await activeCharges(db)).map((c) => c.category).filter(Boolean);
  return { status: 200, body: [...new Set(names)].sort() };
}

async function addCharge(db, officer, data, session) {
  if (!bossedJobs(officer, session).size) return NOT_EDITOR;
  const code = text(data.code, 20);
  if (!code) return invalid('A code is required.');
  const { value, error } = fields(data);
  if (error) return invalid(error);
  const existing = await db.collection(CHARGES).findOne({ code });
  if (existing?.active) return TAKEN;
  const now = new Date();
  const set = { ...value, active: true, updatedBy: officerOf(officer), updatedAt: now };
  try {
    if (existing) await db.collection(CHARGES).updateOne({ code }, { $set: set });
    else await db.collection(CHARGES).insertOne({ code, ...set, createdBy: officerOf(officer), createdAt: now });
  } catch (err) {
    if (err.code === 11000) return TAKEN;
    throw err;
  }
  return ok({ message: 'Charge saved' });
}

async function updateCharge(db, officer, data, session) {
  if (!bossedJobs(officer, session).size) return NOT_EDITOR;
  const code = text(data.code, 20);
  const newCode = text(data.newCode, 20) || code;
  const { value, error } = fields(data);
  if (error) return invalid(error);
  if (!(await db.collection(CHARGES).findOne({ code, active: true }))) return NOT_FOUND;
  if (newCode !== code && (await db.collection(CHARGES).findOne({ code: newCode }))) return TAKEN;
  try {
    await db.collection(CHARGES).updateOne({ code }, { $set: { ...value, code: newCode, updatedBy: officerOf(officer), updatedAt: new Date() } });
  } catch (err) {
    if (err.code === 11000) return TAKEN;
    throw err;
  }
  return ok({ message: 'Charge saved' });
}

async function deleteCharge(db, officer, data, session) {
  if (!bossedJobs(officer, session).size) return NOT_EDITOR;
  const code = text(data.code, 20);
  const charge = await db.collection(CHARGES).findOne({ code, active: true });
  if (!charge) return NOT_FOUND;
  if (data.force !== true && (await db.collection('mdt_reports').findOne({ 'charges.charge': charge.label }))) {
    // The terminal asks again, with `force`.
    return fail(409, 'in_use', 'Reports use this charge. They keep their copy; delete it anyway?', { inUse: true });
  }
  await db.collection(CHARGES).updateOne({ code }, { $set: { active: false, updatedBy: officerOf(officer), updatedAt: new Date() } });
  return ok({ message: 'Charge deleted' });
}

/** One row per charge, added up over the reports that name the citizen. */
async function getCitizenCharges(db, officer, data) {
  const citizenId = String(data.citizenid ?? data.citizenId ?? '');
  if (!/^\d{1,9}$/.test(citizenId)) return invalid('A valid citizen ID is required.');
  const reports = await db
    .collection('mdt_reports')
    .find({ 'charges.citizenId': citizenId, status: { $ne: 'deleted' } })
    .sort({ createdAt: -1 })
    .limit(500)
    .toArray();
  const types = new Map((await db.collection(CHARGES).find({}).toArray()).map((c) => [c.label, c.type]));
  const rows = new Map();
  for (const report of reports) {
    const counted = new Set();
    for (const line of report.charges || []) {
      if (line.citizenId !== citizenId) continue;
      const count = line.count || 1;
      const row = rows.get(line.charge) || {
        charge: line.charge,
        charge_class: types.get(line.charge) || '',
        count: 0,
        report_count: 0,
        report_id: report.reportId,
        datecreated: new Date(report.createdAt).getTime(),
        total_fine: 0,
        total_time: 0,
      };
      row.count += count;
      row.total_fine += (line.fine || 0) * count;
      row.total_time += (line.time || 0) * count;
      if (!counted.has(line.charge)) row.report_count += 1;
      counted.add(line.charge);
      rows.set(line.charge, row);
    }
  }
  const page = Math.max(1, Math.floor(Number(data.page)) || 1);
  const all = [...rows.values()];
  return ok({ charges: all.slice((page - 1) * PAGE, page * PAGE), hasMore: all.length > page * PAGE });
}

module.exports = { getCharges, getChargeCategories, addCharge, updateCharge, deleteCharge, getCitizenCharges };
