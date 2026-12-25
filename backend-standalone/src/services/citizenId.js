// ============================================================
// Night Town API - A citizen ID nothing remembers
// Deleting a character leaves its money, police and phone history behind,
// so its ID must not be handed out again.
// ============================================================

const ATTEMPTS = 50;

// Every place a deleted character's ID stays. The first three are enough for
// new characters; the rest catch older ones that have no such rows.
const USED_IN = [
  ['characters', 'citizenId'],
  ['bank_accounts', 'citizenId'],
  ['devices', 'originalOwnerCitizenId'],
  ['fines', 'citizenId'],
  ['mdt_warrants', 'citizenId'],
  ['mdt_jail_records', 'citizenId'],
  ['mdt_reports', 'suspects.citizenId'],
  ['mdt_reports', 'officers.citizenId'],
  ['mdt_reports', 'victims.citizenId'],
  ['mdt_reports', 'charges.citizenId'],
  ['mdt_bolos', 'subjectId'],
  ['court_cases', 'defendant.citizenId'],
];

async function isUsed(db, citizenId) {
  const hits = await Promise.all(
    USED_IN.map(([collection, field]) => db.collection(collection).findOne({ [field]: citizenId }, { projection: { _id: 1 } }))
  );
  return hits.some(Boolean);
}

/** A free 3-digit ID, else a free 4-digit one, else null. */
async function newCitizenId(db) {
  for (const [from, size] of [[100, 900], [1000, 9000]]) {
    for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
      const candidate = String(Math.floor(from + Math.random() * size));
      if (!(await isUsed(db, candidate))) return candidate;
    }
  }
  return null;
}

module.exports = { newCitizenId };
