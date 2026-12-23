// ============================================================
// Night Town API - MDT officer roster
// The terminal's roster screen over the systems that already exist: police
// job grades from the permission config, the "My team" hire/fire rules
// (adminPlayers.setMember) and the police hub's `police_officers` rows.
// Hiring stays in My team: the terminal has no button for it.
// ============================================================

const { currentConfig } = require('./permissions/store');
const { effectivePermissions } = require('./permissions/engine');
const { managed, setMember } = require('./adminPlayers');
const { OFFICERS, upsertOfficer, applyOfficerAction } = require('./policeRoster');

const ROSTER_LIMIT = 500;
const SEARCH_LIMIT = 20;
const CITIZEN_ID = /^\d{1,9}$/;

const ok = (body) => ({ status: 200, body: { success: true, ...body } });
const fail = (status, error, message) => ({ status, body: { success: false, error, message } });
const NOT_AN_OFFICER = fail(404, 'officer_not_found', 'No officer has that ID.');
const ACCOUNT_REQUIRED = fail(403, 'account_required', 'Sign in with Discord and Roblox first.');

const policeJobs = () => (currentConfig().jobs || []).filter((def) => def.category === 'police');
const policeJob = (jobId) => policeJobs().find((def) => def.jobId === jobId) || null;
const gradeOf = (def, grade) => def?.grades.find((g) => g.grade === (grade ?? 0)) || null;

/** The context "My team" works with, for the officer at the terminal. */
function teamContext(officer, { account, ownerDiscordIds }) {
  const config = currentConfig();
  const perms = effectivePermissions(config, { account, character: officer, ownerDiscordIds });
  return { config, perms, actor: account, character: officer };
}

/** Police jobs this officer may change, as { jobId: highest grade excluded | null }. */
function bossedJobs(officer, session) {
  if (!session.account) return new Map();
  const { jobs } = managed(teamContext(officer, session)).body;
  return new Map(jobs.filter((job) => policeJob(job.jobId)).map((job) => [job.jobId, job.below]));
}

function fullName(character) {
  return String(character.name || `${character.firstName || ''} ${character.lastName || ''}`).trim();
}

async function officerRows(db, characters) {
  const rows = characters.length
    ? await db.collection(OFFICERS).find({ citizenId: { $in: characters.map((c) => String(c.citizenId)) } }).toArray()
    : [];
  return new Map(rows.map((row) => [String(row.citizenId), row]));
}

function rosterRow(character, row) {
  const def = policeJob(character.job.name);
  const [first, ...rest] = fullName(character).split(' ');
  const citizenId = String(character.citizenId);
  return {
    id: citizenId,
    citizenid: citizenId,
    firstName: character.firstName || first || '',
    lastName: character.lastName || rest.join(' '),
    fullName: fullName(character),
    rank: gradeOf(def, character.job.grade)?.label || character.job.gradeName || '',
    callsign: row?.callsign || '',
    badgeNumber: row?.callsign || '',
    badgeId: row?.callsign || '',
    status: row?.duty ? 'On Duty' : 'Off Duty',
    radioChannel: row?.channel && row.channel !== 'OFF' ? row.channel : '',
    department: character.job.name,
    departmentLabel: def?.label || character.job.name,
    certifications: [],
  };
}

async function findOfficerCharacters(db, filter, limit) {
  const jobs = policeJobs().map((def) => def.jobId);
  return db.collection('characters').find({ ...filter, 'job.name': { $in: jobs } }).limit(limit).toArray();
}

async function findOfficer(db, data) {
  const citizenId = String(data.citizenid ?? data.citizenId ?? '');
  if (!CITIZEN_ID.test(citizenId)) return null;
  const character = await db.collection('characters').findOne({ citizenId });
  return character && policeJob(character.job?.name) ? character : null;
}

async function getRoster(db) {
  const characters = await findOfficerCharacters(db, {}, ROSTER_LIMIT);
  const rows = await officerRows(db, characters);
  const roster = characters
    .sort((a, b) => a.job.name.localeCompare(b.job.name) || (b.job.grade ?? 0) - (a.job.grade ?? 0))
    .map((c) => rosterRow(c, rows.get(String(c.citizenId))));
  return ok({ roster, activeUnits: [] });
}

async function searchOfficers(db, officer, data) {
  const query = typeof data.query === 'string' ? data.query.trim().slice(0, 60) : '';
  if (!query) return { status: 200, body: [] };
  const pattern = { $regex: query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
  const characters = await findOfficerCharacters(
    db,
    { $or: [{ name: pattern }, { firstName: pattern }, { lastName: pattern }, { citizenId: pattern }] },
    SEARCH_LIMIT
  );
  const rows = await officerRows(db, characters);
  return { status: 200, body: characters.map((c) => rosterRow(c, rows.get(String(c.citizenId)))) };
}

/** A bare array: the promote window reads the grades directly. */
async function getJobGrades(db, officer, data) {
  const def = policeJob(data.job);
  return { status: 200, body: (def?.grades || []).map((g) => ({ grade: g.grade, name: g.label, isBoss: Boolean(g.isBoss) })) };
}

async function promoteOfficer(db, officer, data, session) {
  if (!session.account) return ACCOUNT_REQUIRED;
  const target = await findOfficer(db, data);
  if (!target) return NOT_AN_OFFICER;
  // A rank change only: moving someone to another department is hiring.
  if (data.job && data.job !== target.job.name) return fail(409, 'not_a_member', 'This officer is not in that department.');
  const grade = typeof data.grade === 'string' && data.grade.trim() !== '' ? Number(data.grade) : data.grade;
  if (!Number.isInteger(grade)) return fail(400, 'invalid_grade', 'That grade does not exist.');
  const result = await setMember(db, teamContext(officer, session), { jobId: target.job.name, citizenId: target.citizenId, body: { grade } });
  if (result.body.success === false) return result;
  return ok({ message: `Rank updated to ${gradeOf(policeJob(target.job.name), grade).label}` });
}

async function fireOfficer(db, officer, data, session) {
  if (!session.account) return ACCOUNT_REQUIRED;
  const target = await findOfficer(db, data);
  if (!target) return NOT_AN_OFFICER;
  // `deleteData` from the terminal is ignored: records are never deleted.
  const result = await setMember(db, teamContext(officer, session), { jobId: target.job.name, citizenId: target.citizenId, body: { grade: null } });
  if (result.body.success === false) return result;
  await db.collection(OFFICERS).updateOne(
    { citizenId: String(target.citizenId), robloxId: String(target.robloxId) },
    { $set: { duty: false, status: '10-7', onBreak: false, breakEndsAt: null, commander: false, dispatch: false, channel: 'OFF' } }
  );
  return ok({ message: `${fullName(target)} has been removed from the department` });
}

/** Your own callsign, or that of an officer below you in a job you run. */
async function updateOfficerCallsign(db, officer, data, session) {
  const target = await findOfficer(db, data);
  if (!target) return NOT_AN_OFFICER;
  if (String(target.citizenId) !== String(officer.citizenId)) {
    const jobs = bossedJobs(officer, session);
    const below = jobs.get(target.job.name);
    if (!jobs.has(target.job.name) || (below !== null && (target.job.grade ?? 0) >= below)) {
      return fail(403, 'rank_too_high', 'You can only change callsigns of officers below you.');
    }
  }
  const row = await upsertOfficer(db, target);
  if (!row) return NOT_AN_OFFICER;
  const result = await applyOfficerAction(db, row, 'callsign', { callsign: data.callsign });
  if (result.status !== 200) return result;
  return ok({ message: result.body.message });
}

module.exports = {
  bossedJobs,
  getRoster,
  searchOfficers,
  getJobGrades,
  promoteOfficer,
  fireOfficer,
  updateOfficerCallsign,
};
