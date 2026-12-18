// ============================================================
// M5: accounts.roles -> accounts.staffRank, plus two reports
// Approved by the owner on 18 December 2026 (docs/ROLES-PERMISSIONS.md
// sections 8 and 13). Runs after the backend that reads staffRank is deployed.
//
// Writes:
// - accounts with no staffRank get one from the old roles list: "admin" ->
//   admin, "staff" -> admin (both could run the same commands before, so
//   nobody loses access), anything else -> player. accounts.roles is
//   left in place (nothing reads it once the new backend runs); removing it is
//   a later clean-up.
// Reports only (nothing is changed; the owner decides):
// - characters whose job is not in `jobs`, or whose grade is not on that
//   job's ladder;
// - inventory items that are not in the `items` catalogue.
// Second run: no account lacks staffRank, so nothing is written.
// ============================================================

const { JOBS, ITEMS } = require('../../src/seeds/rolesData');

const ID = 'm5-staff-ranks-and-checks';
const COLLECTIONS = ['accounts'];

function rankFromRoles(roles) {
  // Case and spaces are ignored, as the permission engine does.
  const list = Array.isArray(roles) ? roles.map((r) => String(r).trim().toLowerCase()) : [];
  if (list.includes('admin') || list.includes('staff')) return 'admin';
  return 'player';
}

// The live tables win; the seed is the fallback before the first start seeded them.
async function loadJobs(db) {
  const rows = await db.collection('jobs').find({}).toArray();
  return rows.length ? rows : JOBS;
}

async function loadItemIds(db) {
  const rows = await db.collection('items').find({}).toArray();
  return new Set((rows.length ? rows : ITEMS).map((i) => i.itemId));
}

function jobProblem(job, jobsById) {
  if (job == null) return null;
  const name = String(typeof job === 'string' ? job : job.name ?? '').trim();
  if (!name) return 'no job name';
  const def = jobsById.get(name);
  if (!def) return `job "${name}" is not in jobs`;
  const grade = typeof job === 'object' ? job.grade : undefined;
  if (grade === undefined || grade === null) return null;
  return def.grades.some((g) => g.grade === Number(grade)) ? null : `grade ${grade} is not on the "${name}" ladder`;
}

async function plan(db) {
  const accounts = await db.collection('accounts').find({ staffRank: { $exists: false } }).toArray();
  const ranks = accounts.map((a) => ({ _id: a._id, accountId: a.accountId, roles: a.roles, staffRank: rankFromRoles(a.roles) }));

  const jobsById = new Map((await loadJobs(db)).map((j) => [j.jobId, j]));
  const jobIssues = [];
  for (const c of await db.collection('characters').find({}).toArray()) {
    const problem = jobProblem(c.job, jobsById);
    if (problem) jobIssues.push({ citizenId: c.citizenId, job: c.job?.name ?? c.job, grade: c.job?.grade, problem });
  }

  const itemIds = await loadItemIds(db);
  const unknownItems = {};
  for (const inv of await db.collection('inventories').find({}).toArray()) {
    const slots = [inv.items, inv.slots].find(Array.isArray) || [];
    for (const slot of slots) {
      if (!slot || typeof slot !== 'object' || itemIds.has(slot.name)) continue;
      const key = String(slot.name ?? '(no name)');
      (unknownItems[key] ||= { count: 0, citizenIds: [] }).count += Number(slot.count) || 1;
      const owner = inv.citizenId || inv.characterCitizenId;
      if (owner && !unknownItems[key].citizenIds.includes(owner)) unknownItems[key].citizenIds.push(owner);
    }
  }
  return { ranks, jobIssues, unknownItems };
}

async function touched(db, result) {
  return { accounts: await db.collection('accounts').find({ _id: { $in: result.ranks.map((r) => r._id) } }).toArray() };
}

async function apply(db, result) {
  let set = 0;
  for (const r of result.ranks) {
    const { matchedCount } = await db.collection('accounts').updateOne(
      { _id: r._id, staffRank: { $exists: false } },
      { $set: { staffRank: r.staffRank, updatedAt: new Date() } }
    );
    if (matchedCount) set++;
  }
  return { staffRankSet: set, jobIssuesReported: result.jobIssues.length, unknownItemsReported: Object.keys(result.unknownItems).length };
}

function describe(result) {
  const byRank = {};
  for (const r of result.ranks) byRank[r.staffRank] = (byRank[r.staffRank] || 0) + 1;
  const lines = [
    `accounts to get a staffRank: ${result.ranks.length} ${JSON.stringify(byRank)}`,
    `characters with a job problem (report only): ${result.jobIssues.length}`,
    ...result.jobIssues.slice(0, 50).map((i) => `  ${i.citizenId}: ${i.problem}`),
    `inventory items not in the catalogue (report only): ${Object.keys(result.unknownItems).length}`,
    ...Object.entries(result.unknownItems).map(([name, v]) => `  ${name}: ${v.count} in ${v.citizenIds.length} inventor${v.citizenIds.length === 1 ? 'y' : 'ies'}`),
  ];
  return lines.join('\n');
}

module.exports = { ID, COLLECTIONS, plan, touched, apply, describe, rankFromRoles };
