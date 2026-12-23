// ============================================================
// Night Town API - Owner dashboard: players, moderation, jobs, bosses,
// money and the job-character picker
// ============================================================

process.env.NODE_ENV = 'test';

const assert = require('node:assert');
const { createMemoryDb } = require('./helpers/memoryDb');

let db;
const dbModule = require('../src/db');
dbModule.getDb = () => db;

const engine = require('../src/services/permissions/engine');
const store = require('../src/services/permissions/store');
const { ensureSeeds } = require('../src/seeds');
const players = require('../src/services/adminPlayers');

const future = new Date(Date.now() + 1e7);
async function freshDb() {
  db = createMemoryDb({
    accounts: [
      { accountId: 'acc_owner', staffRank: 'owner', discord: { id: '1', username: 'own' }, roblox: { id: '9001', username: 'Owner' }, roles: [] },
      { accountId: 'acc_sup', staffRank: 'supervisor', discord: { id: '2', username: 'sup' }, roblox: { id: '9002', username: 'Supa' }, roles: [] },
      { accountId: 'acc_mod', staffRank: 'moderator', discord: { id: '3', username: 'mod' }, roblox: { id: '9003', username: 'Moddy' }, roles: [] },
      {
        accountId: 'acc_ann', discord: { id: '4', username: 'ann' }, roblox: { id: '9004', username: 'AnnPlays', displayName: 'Ann' }, roles: ['player'],
        discordSync: { jobs: { police: 1 }, gangs: {}, units: [{ unitId: 'dispatch', lead: false, jobIds: ['police', 'sheriff'] }] },
      },
    ],
    characters: [
      { citizenId: '11', robloxId: '9004', name: 'Ann Lee', cash: 100, bank: 1000, job: { name: 'unemployed', grade: 0 } },
      { citizenId: '12', robloxId: '9004', name: 'Ann Two', cash: 0, bank: 0, job: { name: 'unemployed', grade: 0 } },
      { citizenId: '21', robloxId: '9002', name: 'Sam Chief', cash: 0, bank: 0, job: { name: 'police', grade: 8 } },
      { citizenId: '31', robloxId: '9003', name: 'Mo Cop', cash: 0, bank: 0, job: { name: 'police', grade: 3 } },
    ],
    sessions: [{ sessionId: 's1', accountId: 'acc_ann', revokedAt: null, expiresAt: future }],
  });
  await ensureSeeds(db);
  store.clearPermissionCache();
}

async function ctxFor(accountId, character = null) {
  const config = await store.getPermissionConfig(db, {}, { fresh: true });
  const account = await db.collection('accounts').findOne({ accountId });
  const perms = engine.effectivePermissions(config, { account, character });
  return { config, perms, actor: account, character, ownerDiscordIds: [] };
}

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`✓ ${name}`);
}

(async () => {
  await test('Gang bosses manage only below their grade; a boss cannot fire non-members', async () => {
    await freshDb();
    const boss = { citizenId: '41', robloxId: '9003', gang: { name: 'familia', grade: 2 } };
    const ctx = await ctxFor('acc_mod', boss);
    const set = (citizenId, grade, gangId = 'familia') => players.setGangMember(db, ctx, { gangId, citizenId, body: { grade } });
    assert.deepStrictEqual(players.managed(ctx).body.gangs.map((g) => [g.gangId, g.below]), [['familia', 2]]);
    assert.strictEqual((await set('11', 1)).status, 200);
    const [entry] = (await players.gangRoster(db, ctx, 'familia')).body.items;
    assert.deepStrictEqual(Object.keys(entry).sort(), ['citizenId', 'gang', 'name']);
    assert.strictEqual((await set('11', 2)).body.error, 'rank_too_high');
    assert.strictEqual((await set('12', null)).body.error, 'not_a_member');
    assert.strictEqual((await set('12', 0, 'mundo')).body.error, 'boss_required');
    assert.strictEqual((await set('11', null)).status, 200);
    const chief = await ctxFor('acc_sup', { citizenId: '21', robloxId: '9002', job: { name: 'police', grade: 8 } });
    const fired = await players.setMember(db, { ...chief, perms: { ...chief.perms, allow: ['jobs.assign.own'], owner: false } }, { jobId: 'police', citizenId: '12', body: { grade: null } });
    assert.strictEqual(fired.body.error, 'not_a_member');
  });

  await test('Search finds accounts by name, id and character', async () => {
    await freshDb();
    assert.deepStrictEqual((await players.searchPlayers(db, 'annp')).body.items.map((i) => i.accountId), ['acc_ann']);
    assert.deepStrictEqual((await players.searchPlayers(db, 'Ann Two')).body.items.map((i) => i.accountId), ['acc_ann'], 'by character name');
    assert.deepStrictEqual((await players.searchPlayers(db, '9002')).body.items.map((i) => i.accountId), ['acc_sup']);
    assert.strictEqual((await players.searchPlayers(db, '.*')).body.items.length, 0, 'regex characters are literal');
    assert.strictEqual((await players.searchPlayers(db, 'a')).status, 400);
    const page = await players.playerPage(db, 'acc_ann');
    assert.strictEqual(page.body.player.characters.length, 2);
    assert.deepStrictEqual(page.body.player.discordJobs, { police: 1 });
    assert.strictEqual((await players.playerPage(db, 'nobody')).status, 404);
    const config = await store.getPermissionConfig(db, {}, { fresh: true });
    const staff = await players.listStaff(db, config, ['3']);
    assert.deepStrictEqual(staff.body.items.map((i) => [i.accountId, i.staffRank.rankId]), [
      ['acc_mod', 'owner'], ['acc_owner', 'owner'], ['acc_sup', 'supervisor'],
    ], 'highest first; an OWNER_DISCORD_IDS account counts as Owner');
    assert.ok(!staff.body.items.some((i) => i.accountId === 'acc_ann'), 'players are not staff');
  });

  await test('Moderation: reason required, rank guard, ban ends sessions, unban', async () => {
    await freshDb();
    const sup = await ctxFor('acc_sup');
    const mod = (ctx, accountId, action, body) => players.moderate(db, ctx, { accountId, action, body });
    assert.strictEqual((await mod(sup, 'acc_ann', 'warn', {})).body.error, 'reason_required');
    assert.strictEqual((await mod(sup, 'acc_ann', 'warn', { reason: 'RDM in city' })).status, 200);
    assert.strictEqual(db.docs('accounts')[3].warnings.length, 1);
    assert.strictEqual((await mod(sup, 'acc_owner', 'ban', { reason: 'nope' })).body.error, 'rank_too_high');
    assert.strictEqual((await mod(await ctxFor('acc_mod'), 'acc_sup', 'kick', { reason: 'test' })).body.error, 'rank_too_high');
    assert.strictEqual((await mod(sup, 'acc_sup', 'kick', { reason: 'test' })).body.error, 'not_yourself');
    assert.strictEqual((await mod(sup, 'acc_ann', 'ban', { reason: 'cheating', days: 0 })).body.error, 'invalid_days');
    const banned = await mod(sup, 'acc_ann', 'ban', { reason: 'cheating', days: 7 });
    assert.strictEqual(banned.status, 200);
    assert.strictEqual(banned.body.player.status, 'banned');
    assert.ok(banned.body.player.ban.until > new Date());
    assert.ok(db.docs('sessions')[0].revokedAt, 'every session ended');
    assert.strictEqual((await mod(sup, 'acc_ann', 'unban', { reason: 'appeal ok' })).body.player.status, 'active');
    assert.strictEqual((await mod(sup, 'acc_ann', 'unban', { reason: 'again' })).body.error, 'not_banned');
    const actions = db.docs('admin_audit').map((r) => r.action);
    assert.deepStrictEqual(actions, ['player_warn', 'player_ban', 'player_unban']);
    assert.ok(db.docs('admin_audit').every((r) => r.actor.accountId === 'acc_sup' && r.reason));
  });

  await test('Staff job and gang assignment', async () => {
    await freshDb();
    // Assigning hands out the grade's keys, so only someone holding them may (the Owner here).
    const sup = await ctxFor('acc_owner');
    const res = await players.assignGroup(db, sup, { citizenId: '12', kind: 'job', body: { jobId: 'ems', grade: 2, reason: 'hired by EMS' } });
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    assert.strictEqual(db.docs('characters')[1].job.gradeName, 'Doctor');
    assert.strictEqual((await players.assignGroup(db, sup, { citizenId: '12', kind: 'job', body: { jobId: 'ems', grade: 9, reason: 'x x' } })).body.error, 'invalid_grade');
    assert.strictEqual((await players.assignGroup(db, sup, { citizenId: '12', kind: 'job', body: { jobId: 'police', grade: 1, units: ['court_security'], reason: 'x x' } })).body.error, 'invalid_units');
    const gang = await players.assignGroup(db, sup, { citizenId: '12', kind: 'gang', body: { gangId: 'mundo', grade: 0, reason: 'joined' } });
    assert.strictEqual(gang.status, 200);
    assert.strictEqual(db.docs('characters')[1].gang.name, 'mundo');
    await players.assignGroup(db, sup, { citizenId: '12', kind: 'gang', body: { gangId: null, reason: 'left' } });
    assert.strictEqual(db.docs('characters')[1].gang, null);
    // Not on your own characters, and not a grade whose keys you lack (QA #33).
    const realSup = await ctxFor('acc_sup');
    assert.strictEqual((await players.assignGroup(db, realSup, { citizenId: '21', kind: 'job', body: { jobId: 'ems', grade: 0, reason: 'self hire' } })).body.error, 'own_character');
    assert.strictEqual((await players.assignGroup(db, realSup, { citizenId: '12', kind: 'job', body: { jobId: 'la_mesa', grade: 0, reason: 'hire' } })).status, 200, 'a grade with no keys');
    const ia = await players.assignGroup(db, realSup, { citizenId: '12', kind: 'job', body: { jobId: 'police', grade: 1, reason: 'hire', units: [{ unitId: 'internal_affairs', lead: true }] } });
    assert.strictEqual(ia.status, 403);
    assert.ok(ia.body.permissions.includes('police.powers'));
    const owner = await ctxFor('acc_owner');
    assert.strictEqual((await players.assignGroup(db, owner, { citizenId: '12', kind: 'job', body: { jobId: 'police', grade: 10, reason: 'owner hire' } })).status, 200, 'the Owner may');
  });

  await test('Bosses: roster, grades below their own, never yourself, Discord floor', async () => {
    await freshDb();
    // Mo (moderator) plays a police corporal: not a boss.
    const corporal = await ctxFor('acc_mod', db.docs('characters')[3]);
    assert.strictEqual((await players.jobRoster(db, corporal, 'police')).status, 403);
    // Sam (supervisor) plays the LSPD Chief: boss, but jobs.assign.any too. Use a plain player boss instead.
    await db.collection('accounts').updateOne({ accountId: 'acc_mod' }, { $set: { staffRank: 'player' } });
    await db.collection('characters').updateOne({ citizenId: '31' }, { $set: { 'job.grade': 7 } });
    const boss = await ctxFor('acc_mod', { ...db.docs('characters')[3] });
    const roster = await players.jobRoster(db, boss, 'police');
    assert.strictEqual(roster.status, 200);
    assert.deepStrictEqual(roster.body.items.map((c) => c.citizenId).sort(), ['21', '31']);
    const set = (citizenId, grade) => players.setMember(db, boss, { jobId: 'police', citizenId, body: { grade } });
    assert.strictEqual((await set('12', 6)).status, 200, 'hire below own grade');
    assert.strictEqual(db.docs('characters')[1].job.name, 'police');
    assert.strictEqual((await set('12', 7)).body.error, 'rank_too_high', 'not to own grade');
    assert.strictEqual((await set('21', 1)).body.error, 'rank_too_high', 'not someone above');
    assert.strictEqual((await set('31', 1)).body.error, 'not_yourself');
    assert.strictEqual((await set('12', null)).status, 200, 'fire');
    assert.strictEqual(db.docs('characters')[1].job.name, 'unemployed');
    // Ann's Discord role gives police grade 1 to her picked character.
    await db.collection('accounts').updateOne({ accountId: 'acc_ann' }, { $set: { 'roleCharacters.job:police': '11' } });
    await db.collection('characters').updateOne({ citizenId: '11' }, { $set: { job: { name: 'police', grade: 3, source: 'discord' } } });
    assert.strictEqual((await set('11', 0)).body.error, 'discord_floor');
    assert.strictEqual((await set('11', null)).body.error, 'discord_floor');
    assert.strictEqual((await set('11', 2)).status, 200, 'down to the floor is fine');

    // jobs.assign.law_enforcement widens the jobs, not the grades (QA #33).
    await db.collection('characters').updateOne({ citizenId: '31' }, { $set: { 'job.grade': 9 } });
    const deputyChief = await ctxFor('acc_mod', { ...db.docs('characters')[3] });
    const le = (jobId, citizenId, grade) => players.setMember(db, deputyChief, { jobId, citizenId, body: { grade } });
    assert.strictEqual((await le('police', '31', 10)).body.error, 'not_yourself');
    assert.strictEqual((await le('police', '12', 9)).body.error, 'rank_too_high', 'not to own grade');
    await db.collection('characters').updateOne({ citizenId: '21' }, { $set: { 'job.grade': 10 } });
    assert.strictEqual((await le('police', '21', null)).body.error, 'rank_too_high', 'cannot fire the Chief');
    assert.strictEqual((await le('sheriff', '12', 7)).body.error, 'rank_too_high', 'not the Sheriff grade');
    assert.strictEqual((await le('sheriff', '12', 6)).status, 200, 'other police jobs below their top grade');
    // A boss can't use an alt character either.
    await db.collection('characters').insertOne({ citizenId: '32', robloxId: '9003', name: 'Mo Alt', job: { name: 'unemployed', grade: 0 } });
    assert.strictEqual((await le('police', '32', 5)).body.error, 'own_character');
  });

  await test('Money adjust: one $inc, never below zero, audited', async () => {
    await freshDb();
    const hm = await ctxFor('acc_owner');
    const adjust = (body) => players.adjustMoney(db, hm, { citizenId: '11', body });
    assert.deepStrictEqual((await adjust({ account: 'bank', amount: 500, reason: 'refund' })).body, { success: true, cash: 100, bank: 1500 });
    assert.strictEqual((await adjust({ account: 'cash', amount: -101, reason: 'fine' })).body.error, 'insufficient_funds');
    assert.strictEqual((await adjust({ account: 'cash', amount: -100, reason: 'fine' })).body.cash, 0);
    assert.strictEqual((await adjust({ account: 'crypto', amount: 1, reason: 'x x' })).body.error, 'invalid_account');
    assert.strictEqual((await adjust({ account: 'bank', amount: 1.5, reason: 'x x' })).body.error, 'invalid_amount');
    assert.strictEqual((await adjust({ account: 'bank', amount: 5 })).body.error, 'reason_required');
    assert.strictEqual((await players.adjustMoney(db, hm, { citizenId: '99', body: { account: 'bank', amount: 1, reason: 'x x' } })).status, 404);
    assert.strictEqual(db.docs('admin_audit').filter((r) => r.action === 'money_adjusted').length, 2);
    const supSelf = await players.adjustMoney(db, await ctxFor('acc_sup'), { citizenId: '21', body: { account: 'bank', amount: 1000, reason: 'self pay' } });
    assert.strictEqual(supSelf.body.error, 'own_character');
  });

  await test('Job character: pick, switch, follow the roles', async () => {
    await freshDb();
    const config = await store.getPermissionConfig(db, {}, { fresh: true });
    const ann = () => db.collection('accounts').findOne({ accountId: 'acc_ann' });
    const pick = async (body) => players.pickRoleCharacter(db, { config, account: await ann(), robloxId: '9004', body });
    assert.strictEqual((await pick({ kind: 'job', id: 'ems', citizenId: '11' })).body.error, 'not_given');
    assert.strictEqual((await pick({ kind: 'job', id: 'police', citizenId: '21' })).status, 403, 'not her character');
    const first = await pick({ kind: 'job', id: 'police', citizenId: '11' });
    assert.strictEqual(first.status, 200, JSON.stringify(first.body));
    assert.deepStrictEqual(first.body.character.job.units, [{ unitId: 'dispatch', lead: false }]);
    assert.strictEqual(first.body.character.job.source, 'discord');
    await pick({ kind: 'job', id: 'police', citizenId: '12' });
    assert.strictEqual(db.docs('characters')[0].job.name, 'unemployed', 'the other character steps down');
    assert.strictEqual(db.docs('characters')[1].job.name, 'police');

    // A higher Discord grade lifts the character; losing the role ends the job.
    await players.applyRoleCharacters(db, config, await ann(), { jobs: { police: 8 }, gangs: {}, units: [] });
    assert.strictEqual(db.docs('characters')[1].job.grade, 8);
    assert.deepStrictEqual(db.docs('characters')[1].job.units, []);
    await players.applyRoleCharacters(db, config, await ann(), { jobs: {}, gangs: {}, units: [] });
    assert.strictEqual(db.docs('characters')[1].job.name, 'unemployed');
    assert.strictEqual((await ann()).roleCharacters['job:police'], undefined);
  });

  console.log(`\n${passed} admin player tests passed.`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
