// ============================================================
// Runs migrations on NightUi at startup, on request.
// NightUi has no shell, so a migration is requested with a small file next to
// index.js (written through the Awtad file manager):
//
//   migrate.request.json   {"run": ["m1", "m2", "m4"], "apply": false}
//
// At the next start the API takes the file (renames it, so a crash or a
// restart never runs it twice), runs each migration's plan and logs it.
// With "apply": true it then backs up every document it will touch to
// backups-db/ and applies. The outcome is logged and written to
// migrate.result-<time>.json. Without the file nothing happens.
// ============================================================

const fs = require('node:fs');
const path = require('node:path');
const { MIGRATIONS, backup } = require('./run');

const REQUEST = 'migrate.request.json';

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

function takeRequest(dir) {
  const file = path.join(dir, REQUEST);
  if (!fs.existsSync(file)) return null;
  const taken = path.join(dir, `migrate.request.taken-${stamp()}.json`);
  fs.renameSync(file, taken);
  let request;
  try {
    request = JSON.parse(fs.readFileSync(taken, 'utf8'));
  } catch (err) {
    return { error: `unreadable ${REQUEST}: ${err.message}` };
  }
  const run = Array.isArray(request.run) ? request.run.map(String) : [];
  const unknown = run.filter((key) => !MIGRATIONS[key]);
  if (!run.length || unknown.length) return { error: `"run" must list known migrations (${Object.keys(MIGRATIONS).join(', ')}); unknown: ${unknown.join(', ') || 'none given'}` };
  return { run, apply: request.apply === true };
}

/** Returns null when no migration was requested. Never throws. */
async function runRequestedMigrations(db, { dir = process.cwd(), log = console } = {}) {
  let request;
  try {
    request = takeRequest(dir);
  } catch (err) {
    request = { error: err.message };
  }
  if (!request) return null;

  const result = { at: new Date().toISOString(), ...request, migrations: [] };
  if (!request.error) {
    for (const key of request.run) {
      const migration = MIGRATIONS[key];
      const entry = { id: migration.ID };
      result.migrations.push(entry);
      try {
        const plan = await migration.plan(db);
        entry.plan = migration.describe(plan);
        log.info(`[Migrate] ${migration.ID} plan:\n${entry.plan}`);
        if (request.apply) {
          const saved = backup(migration, await migration.touched(db, plan));
          entry.backup = saved.file;
          entry.outcome = await migration.apply(db, plan);
          log.info(`[Migrate] ${migration.ID} applied (backup ${path.basename(saved.file)}): ${JSON.stringify(entry.outcome)}`);
        }
      } catch (err) {
        entry.error = err.message;
        log.error(`[Migrate] ${migration.ID} failed: ${err.message}. Later migrations were not run.`);
        break;
      }
    }
  } else {
    log.error(`[Migrate] ${request.error}`);
  }
  try {
    fs.writeFileSync(path.join(dir, `migrate.result-${stamp()}.json`), JSON.stringify(result, null, 2));
  } catch (err) {
    log.error(`[Migrate] Could not write the result file: ${err.message}`);
  }
  return result;
}

module.exports = { runRequestedMigrations, REQUEST };
