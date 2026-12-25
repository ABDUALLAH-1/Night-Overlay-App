// ============================================================
// Night Town API - Timed jail sentences (docs/DATA-PLAN.md 6d)
// The MDT sentence is the source: it jails the account until `releaseAt`
// whether or not Discord cooperates, and the Jail role follows it. A role
// given by hand is never taken off.
// ============================================================

const crypto = require('node:crypto');
const logger = require('../logger');
const { getAuthConfig } = require('../config');

const RECORDS = 'mdt_jail_records';
const SWEEP_MS = 60 * 1000;

/** Real time of one sentence month. Change JAIL_MONTH_SECONDS to retune. */
const monthMs = () => (Number(process.env.JAIL_MONTH_SECONDS) > 0 ? Number(process.env.JAIL_MONTH_SECONDS) : 60) * 1000;

const openSentence = (robloxId, now) => ({ robloxId: String(robloxId), releaseAt: { $gt: now }, releasedAt: { $exists: false } });

async function isJailed(db, robloxId, now = new Date()) {
  return Boolean(await db.collection(RECORDS).findOne(openSentence(robloxId, now)));
}

/** The Jail role on the live server, through the bot. Replaced in tests. */
function botDiscord(db) {
  // Required here: these load the auth and database chains.
  const { getGate } = require('./discordGate');
  const { getNightbotDb } = require('../db');
  const { getPermissionConfig } = require('./permissions/store');
  const { memberByBot, setMemberRole } = require('./oauthProviders');

  async function target() {
    const cfg = getAuthConfig();
    const { gate } = await getGate(cfg, getNightbotDb());
    if (!gate || !cfg.discord.botToken) throw new Error('the Discord bot is not configured');
    const config = await getPermissionConfig(db, { cfg, gate });
    const row = config.roleMappings.find((r) => r.target?.flag === 'jailed' && r.discordRoleId);
    if (!row) throw new Error('no Discord role is mapped as Jail');
    return { cfg, gate, token: cfg.discord.botToken, guildId: gate.guildId, roleId: String(row.discordRoleId) };
  }

  return {
    /** { hasRole, joinedAt }, or null when they are not in the server. */
    async member(userId) {
      const { token, guildId, roleId } = await target();
      const member = await memberByBot(token, guildId, userId);
      return member ? { hasRole: member.roles.includes(roleId), joinedAt: member.joinedAt } : null;
    },
    async setRole(userId, on) {
      const { token, guildId, roleId } = await target();
      await setMemberRole(token, guildId, userId, roleId, on);
    },
    /** Re-reads the member's roles so a removed Jail role stops blocking at once. */
    async resync(account) {
      const { cfg, gate, token, guildId } = await target();
      const member = await memberByBot(token, guildId, account.discord.id);
      if (member) await require('./permissions/sync').syncDiscordRoles(db, { cfg, gate }, account, member.roles);
    },
  };
}

let discordFor = botDiscord;
/** Tests only: a stand-in Discord; no argument restores the bot. */
const setDiscord = (fake) => { discordFor = fake ? () => fake : botDiscord; };

// Sentences and the sweep change the same role, so they take turns.
let queue = Promise.resolve();
const inTurn = (task) => {
  const run = queue.then(task);
  queue = run.catch(() => {});
  return run;
};

const save = (db, record, set) => {
  Object.assign(record, set);
  return db.collection(RECORDS).updateOne({ recordId: record.recordId }, { $set: { ...set, updatedAt: new Date() } });
};

/** Brings one record and the member's role in line with each other. */
async function settle(db, record, now = new Date()) {
  const discord = discordFor(db);
  const account = record.robloxId ? await db.collection('accounts').findOne({ 'roblox.id': record.robloxId }) : null;
  const userId = account?.discord?.id;
  const active = !record.releasedAt && record.releaseAt > now;
  try {
    if (active) {
      if (!userId) return save(db, record, { roleStatus: 'failed' });
      const member = await discord.member(userId);
      // Gone from the server: the role is owed again when they come back.
      if (!member) return save(db, record, { roleStatus: 'failed' });
      // Leaving and rejoining drops roles, so that is not staff removing it.
      const rejoined = record.roleAddedAt && member.joinedAt > record.roleAddedAt;
      if (record.roleStatus === 'added' && !rejoined) {
        // Staff took the role off: the account's role-backed sentences end now.
        if (!member.hasRole) {
          await db.collection(RECORDS).updateMany(
            { ...openSentence(record.robloxId, now), roleStatus: 'added' },
            { $set: { releasedAt: now, roleStatus: 'removed', updatedAt: now } }
          );
          await discord.resync(account);
        }
        return null;
      }
      if (member.hasRole) {
        const ours = record.roleAdded
          || Boolean(await db.collection(RECORDS).findOne({ robloxId: record.robloxId, roleAdded: true, roleStatus: { $ne: 'removed' } }));
        return save(db, record, { roleStatus: 'added', roleAdded: ours, roleAddedAt: now });
      }
      // Written first, so a crash or a lost reply still takes the role off.
      await save(db, record, { roleAdded: true });
      try {
        await discord.setRole(userId, true);
      } catch (err) {
        // Only a clear refusal proves the role was not put on.
        if (err.status >= 400 && err.status < 500) await save(db, record, { roleAdded: false });
        throw err;
      }
      return save(db, record, { roleStatus: 'added', roleAddedAt: now });
    }

    const releasedAt = record.releasedAt || record.releaseAt;
    const other = await db.collection(RECORDS).findOne(openSentence(record.robloxId, now));
    if (other) {
      if (record.roleAdded) await db.collection(RECORDS).updateOne({ recordId: other.recordId }, { $set: { roleAdded: true } });
      return save(db, record, { releasedAt, roleStatus: 'removed' });
    }
    // The sentence is over even if Discord won't take the role off yet.
    await save(db, record, { releasedAt });
    if (record.roleAdded && userId) {
      if ((await discord.member(userId))?.hasRole) await discord.setRole(userId, false);
      // Off now: a retry must not take off a role given by hand afterwards.
      await save(db, record, { roleAdded: false, resyncDue: true });
    }
    if (record.resyncDue && account) await discord.resync(account);
    return save(db, record, { roleStatus: 'removed' });
  } catch (err) {
    logger.warn('[Jail] Discord role not updated; retrying later:', { recordId: record.recordId, error: err.message });
    // A role already on stays "added", so staff removing it during an outage still counts.
    if (active && record.roleStatus === 'added') return null;
    return save(db, record, { roleStatus: 'failed' });
  }
}

/** Settles the latest copy of one record, in turn. */
const settleInTurn = (db, recordId, now) => inTurn(async () => {
  const record = await db.collection(RECORDS).findOne({ recordId });
  if (record && record.roleStatus !== 'removed') await settle(db, record, now || new Date());
});

// How long a sentence waits for Discord before answering without it.
const ROLE_WAIT_MS = 3000;
const sentenceListeners = new Set();
/** Called with the Roblox ID as soon as an account is jailed. */
const onSentence = (listener) => sentenceListeners.add(listener);

/** Records a sentence and puts the role on. Returns the stored record. */
async function sentence(db, { citizen, months, reportId, officer, source = 'mdt', caseId }) {
  const now = new Date();
  const record = {
    recordId: `jail_${crypto.randomBytes(6).toString('hex')}`,
    citizenId: String(citizen.citizenId),
    ...(citizen.robloxId ? { robloxId: String(citizen.robloxId) } : {}),
    months,
    reportId,
    source,
    ...(caseId ? { caseId } : {}),
    releaseAt: new Date(now.getTime() + months * monthMs()),
    roleStatus: 'pending',
    roleAdded: false,
    createdBy: officer,
    createdAt: now,
    updatedAt: now,
  };
  // Stored before queueing: the app block must not wait for Discord.
  await db.collection(RECORDS).insertOne(record);
  if (record.robloxId) for (const listener of sentenceListeners) listener(record.robloxId);
  let timer;
  await Promise.race([
    settleInTurn(db, record.recordId, now).catch((err) => logger.warn('[Jail] Sentence not settled:', { error: err.message })),
    new Promise((resolve) => { timer = setTimeout(resolve, ROLE_WAIT_MS); }),
  ]);
  clearTimeout(timer);
  return db.collection(RECORDS).findOne({ recordId: record.recordId });
}

/**
 * A judge shortens a running sentence, or cancels it with 0 months. Returns
 * false when it has already ended. The role follows as for any release.
 */
async function revise(db, recordId, months, { revisedBy, caseId }) {
  const changed = await inTurn(async () => {
    const record = await db.collection(RECORDS).findOne({ recordId });
    const now = new Date();
    if (!record || record.releasedAt || !(record.releaseAt > now)) return false;
    const releaseAt = months ? new Date(new Date(record.createdAt).getTime() + months * monthMs()) : now;
    await save(db, record, {
      ...(months ? { months } : {}),
      originalMonths: record.originalMonths ?? record.months,
      revisedBy,
      revisedAt: now,
      caseId,
      releaseAt,
      ...(releaseAt <= now ? { releasedAt: now } : {}),
    });
    return true;
  });
  if (!changed) return false;
  let timer;
  await Promise.race([
    settleInTurn(db, recordId).catch((err) => logger.warn('[Jail] Change not settled:', { error: err.message })),
    new Promise((resolve) => { timer = setTimeout(resolve, ROLE_WAIT_MS); }),
  ]);
  clearTimeout(timer);
  return true;
}

/** One turn per record, so a new sentence never waits for the whole sweep. */
async function sweep(db, now = new Date()) {
  const records = await db.collection(RECORDS).find({ roleStatus: { $in: ['pending', 'added', 'failed'] } }).limit(500).toArray();
  // Each is re-read: an earlier record of the same account may have ended it.
  for (const record of records) await settleInTurn(db, record.recordId, now);
}

/** Runs the sweep at start, then every minute. Returns a stop function. */
function startJailSweep(getDb) {
  let busy = false;
  const tick = async () => {
    const db = getDb();
    if (!db || busy) return;
    busy = true;
    try {
      await sweep(db);
    } catch (err) {
      logger.warn('[Jail] Sweep failed:', { error: err.message });
    } finally {
      busy = false;
    }
  };
  tick();
  const timer = setInterval(tick, SWEEP_MS);
  timer.unref?.();
  return () => clearInterval(timer);
}

module.exports = { isJailed, sentence, revise, sweep, startJailSweep, onSentence, setDiscord, monthMs };
