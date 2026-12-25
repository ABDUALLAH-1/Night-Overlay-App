// ============================================================
// Night Town API - DOJ: cases, warrant approval, verdicts and lawyers
// ============================================================

process.env.NODE_ENV = 'test';

const assert = require('node:assert');
const court = require('../src/services/courtStore');
const jail = require('../src/services/jail');
const { handleMdtAction } = require('../src/services/mdtStore');
const { createMemoryDb } = require('./helpers/memoryDb');

let online = ['33'];
court.setLiveData(async () => ({ players: online.map((id) => ({ Player: `P:${id}` })) }));
jail.setDiscord({ member: async () => null, setRole: async () => {}, resync: async () => {} });

const person = (citizenId, robloxId, job) => ({ citizenId, robloxId, name: `Person ${citizenId}`, job });
const account = (id, activeCitizenId) => ({ accountId: `a${id}`, roblox: { id }, activeCitizenId });
const createDb = () =>
  createMemoryDb({
    characters: [
      person('2', '22', { name: 'police', grade: 8 }),
      person('3', '33', { name: 'doj', grade: 1 }),
      { ...person('4', '44', { name: 'unemployed' }), bank: 1000 },
      person('5', '55', { name: 'lawyer', grade: 0 }),
      person('6', '66', { name: 'unemployed' }),
    ],
    accounts: [account('22', '2'), account('33', '3'), account('44', '4'), account('55', '5'), account('66', '6')],
    mdt_reports: [{ reportId: '1001', title: 'Robbery', content: '<p>Took it</p>', suspects: [{ citizenId: '4' }], charges: [], status: 'open' }],
  });

const judge = { citizenId: '3', robloxId: '33' };
const accused = { citizenId: '4', robloxId: '44' };
const lawyer = { citizenId: '5', robloxId: '55' };
const other = { citizenId: '6', robloxId: '66' };
const police = (db, event, data) => handleMdtAction(db, '22', event, data);

async function runTests() {
  console.log('--- Running Court Tests ---');
  let db = createDb();
  const reportId = '1001';
  const sent = await police(db, 'sendCaseToCourt', { reportId, citizenId: '4' });
  assert.strictEqual(sent.status, 200, JSON.stringify(sent.body));
  const { caseId } = sent.body;
  assert.strictEqual((await police(db, 'sendCaseToCourt', { reportId, citizenId: '4' })).status, 409);
  assert.strictEqual((await police(db, 'sendCaseToCourt', { reportId, citizenId: '6' })).status, 404);

  const count = async (who) => (await court.listCases(db, who)).body.cases.length;
  assert.deepStrictEqual([await count(judge), await count(accused), await count(lawyer), await count(other)], [1, 1, 0, 0]);
  assert.strictEqual((await court.getCase(db, lawyer, caseId)).status, 404);
  assert.strictEqual((await court.pickLawyer(db, other, caseId, { lawyerId: '5' })).status, 404);
  assert.strictEqual((await court.pickLawyer(db, accused, caseId, { lawyerId: '5' })).status, 200);
  assert.deepStrictEqual([await count(lawyer), await count(other)], [1, 0]);
  console.log('✓ Police send a case; only the judge, the accused and their lawyer see it');

  const fined = await police(db, 'giveCitation', { citizenId: '4', fine: 500 });
  const fineId = fined.body.fine.id;
  await police(db, 'sendToJail', { citizenId: '4', months: 30 });
  assert.strictEqual((await court.changeFine(db, lawyer, caseId, fineId, { amount: 0 })).body.error, 'not_judge');
  assert.strictEqual((await court.changeFine(db, judge, caseId, fineId, { amount: 900 })).status, 400);
  db.docs('fines')[0].status = 'paid';
  assert.strictEqual((await court.changeFine(db, judge, caseId, fineId, { amount: 200 })).body.refunded, 300);
  assert.strictEqual((await court.changeFine(db, judge, caseId, fineId, { amount: 0 })).body.refunded, 200);
  assert.strictEqual(db.docs('characters').find((c) => c.citizenId === '4').bank, 1500);
  assert.strictEqual(db.docs('fines')[0].status, 'void');
  assert.strictEqual((await court.changeFine(db, judge, caseId, fineId, { amount: 0 })).status, 404);
  console.log('✓ A judge reduces or cancels a fine and paid money comes back once');

  const [sentence] = db.docs('mdt_jail_records');
  assert.strictEqual((await court.changeSentence(db, judge, caseId, sentence.recordId, { months: 40 })).status, 400);
  assert.strictEqual((await court.changeSentence(db, judge, caseId, sentence.recordId, { months: 10 })).status, 200);
  assert.strictEqual(db.docs('mdt_jail_records')[0].releaseAt - sentence.createdAt, 10 * jail.monthMs());
  assert.strictEqual((await court.changeSentence(db, judge, caseId, sentence.recordId, { months: 0 })).status, 200);
  assert.strictEqual(await jail.isJailed(db, '44'), false);
  assert.strictEqual((await court.changeSentence(db, judge, caseId, sentence.recordId, { months: 0 })).body.error, 'sentence_ended');
  assert.strictEqual((await court.sentence(db, judge, caseId, { months: 5 })).status, 200);
  assert.strictEqual(await jail.isJailed(db, '44'), true);
  assert.strictEqual(db.docs('mdt_jail_records')[1].source, 'court');
  const detail = (await court.getCase(db, lawyer, caseId)).body.case;
  assert.strictEqual(detail.content, 'Took it');
  assert.strictEqual(detail.verdicts.length, 5);
  assert.strictEqual((await court.closeCase(db, judge, caseId)).status, 200);
  assert.strictEqual((await court.sentence(db, judge, caseId, { months: 1 })).body.error, 'case_closed');
  console.log('✓ A judge shortens, cancels and gives sentences through the jail system');

  db = createDb();
  const warrant = await police(db, 'issueWarrant', { reportId, citizenid: '6' });
  assert.strictEqual(warrant.body.pending, true, JSON.stringify(warrant.body));
  assert.deepStrictEqual((await police(db, 'getActiveWarrants', {})).body, []);
  assert.strictEqual((await police(db, 'issueWarrant', { reportId, citizenid: '6' })).status, 409);
  assert.strictEqual((await court.pendingWarrants(db, judge)).body.warrants.length, 1);
  assert.strictEqual((await court.decideWarrant(db, lawyer, warrant.body.warrantId, { approve: true })).status, 403);
  assert.strictEqual((await court.decideWarrant(db, judge, warrant.body.warrantId, { approve: true })).status, 200);
  assert.strictEqual((await police(db, 'getActiveWarrants', {})).body.length, 1);
  const waiting = await police(db, 'issueWarrant', { reportId, citizenid: '5' });
  assert.strictEqual(waiting.body.pending, true);
  const minute = 60_000;
  assert.strictEqual(await court.sweepWarrants(db, 0), 0); // judge present
  online = [];
  assert.strictEqual(await court.sweepWarrants(db, 10 * minute), 0);
  online = ['33']; // a quick reconnect starts the wait again
  assert.strictEqual(await court.sweepWarrants(db, 11 * minute), 0);
  online = [];
  assert.strictEqual(await court.sweepWarrants(db, 12 * minute), 0);
  assert.strictEqual(await court.sweepWarrants(db, 14 * minute), 0);
  assert.strictEqual(await court.sweepWarrants(db, 15 * minute), 1);
  assert.strictEqual((await police(db, 'getActiveWarrants', {})).body.length, 2);
  console.log('✓ A waiting warrant goes active once the judge has been gone');
  assert.strictEqual((await police(db, 'issueWarrant', { reportId, citizenid: '4' })).body.pending, false);
  console.log('✓ A warrant waits for a judge who is in the server, else it is active at once');
}

runTests().then(() => process.exit(0)).catch((err) => {
  console.error(err);
  process.exit(1);
});
