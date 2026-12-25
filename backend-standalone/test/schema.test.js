// ============================================================
// Night Town API - Schema setup tests
// Validators only warn, shared collections are never touched, and one
// failing index does not stop the others.
// ============================================================

const assert = require('node:assert');
const { INDEXES, VALIDATORS, ensureSchema } = require('../src/schema');

const SHARED = ['users', 'verify_roblox_links', 'verify_applications', 'verify_pending_reviews', 'verification_meta', 'legacy_data'];

function stubDb({ existing = [], failIndex = null } = {}) {
  const calls = { indexes: [], commands: [], created: [] };
  return {
    calls,
    collection: (name) => ({
      createIndex: async (key, options) => {
        if (failIndex && failIndex(name, key)) throw new Error('duplicate key');
        calls.indexes.push({ name, key, options });
      },
    }),
    listCollections: () => ({ toArray: async () => existing.map((name) => ({ name })) }),
    command: async (cmd) => calls.commands.push(cmd),
    createCollection: async (name, options) => calls.created.push({ name, options }),
  };
}

async function runTests() {
  console.log('--- Running Schema Tests ---');

  {
    for (const name of SHARED) {
      assert.ok(!(name in INDEXES), `${name} must not get indexes`);
      assert.ok(!(name in VALIDATORS), `${name} must not get a validator`);
    }
    console.log('✓ Shared collections are left alone');
  }

  {
    const db = stubDb({ existing: ['characters', 'fines'] });
    await ensureSchema(db);
    const all = [...db.calls.commands, ...db.calls.created.map((c) => c.options)];
    assert.strictEqual(all.length, Object.keys(VALIDATORS).length);
    for (const options of all) {
      assert.strictEqual(options.validationAction, 'warn');
      assert.strictEqual(options.validationLevel, 'moderate');
    }
    assert.deepStrictEqual(db.calls.commands.map((c) => c.collMod).sort(), ['characters', 'fines']);
    const indexCount = Object.values(INDEXES).reduce((n, list) => n + list.length, 0);
    assert.strictEqual(db.calls.indexes.length, indexCount);
    console.log('✓ Validators warn only; every index is requested');
  }

  {
    const db = stubDb({ failIndex: (name, key) => name === 'characters' && 'iban' in key });
    await ensureSchema(db);
    const indexCount = Object.values(INDEXES).reduce((n, list) => n + list.length, 0);
    assert.strictEqual(db.calls.indexes.length, indexCount - 1);
    console.log('✓ A failing index does not stop the others');
  }

  {
    const has = (name, key) => (INDEXES[name] || []).some(([k]) => JSON.stringify(k) === JSON.stringify(key));
    assert.ok(has('auth_devices', { tokenHash: 1 }), 'auth_devices.tokenHash is looked up on every legacy token');
    assert.ok(has('radio_channels', { owner: 1 }), 'radio_channels.owner is counted on channel create');
    console.log('✓ Token and radio owner lookups have indexes');
  }

  {
    const unique = (name, key) => (INDEXES[name] || []).find(([k, o]) => JSON.stringify(k) === JSON.stringify(key) && o?.unique)?.[1];
    assert.ok(unique('mdt_charges', { code: 1 }), 'a charge code names one charge');
    assert.ok(unique('vehicle_impounds', { impoundId: 1 }));
    assert.deepStrictEqual(unique('vehicle_impounds', { plate: 1 }).partialFilterExpression, { status: 'held' });
    console.log('✓ One charge per code and one open impound per plate');
  }

  {
    const { required, properties } = VALIDATORS.mdt_jail_records;
    for (const field of ['robloxId', 'releaseAt', 'releasedAt', 'roleStatus', 'roleAdded']) {
      assert.ok(field in properties && !required.includes(field), `${field} is optional so old jail records stay valid`);
    }
    console.log('✓ Old jail records stay valid');
  }

  {
    const numbers = INDEXES.devices.filter(([k]) => JSON.stringify(k) === '{"phoneNumber":1}');
    assert.strictEqual(numbers.length, 2, 'the plain lookup index stays beside the unique one');
    assert.strictEqual(numbers[1][1].name, 'phoneNumber_unique');
    assert.ok(!VALIDATORS.devices.required, 'old device records have no fixed shape');
    const live = INDEXES.phone_calls.find(([k]) => 'activeDevices' in k)[1];
    assert.ok(live.unique, 'a phone is in one live call at a time');
    console.log('✓ Phone numbers and live calls are unique');
  }

  {
    const erlc = INDEXES.dispatch_calls.find(([k]) => 'erlcKey' in k)[1];
    assert.ok(erlc.unique && erlc.partialFilterExpression, 'an in-game call is stored once; other calls have no key');
    assert.deepStrictEqual(VALIDATORS.phone_messages.properties.type.enum, ['text', 'photo', 'voice']);
    console.log('✓ Media messages and dispatch calls are described');
  }

  {
    for (const [name, id] of [['news_articles', 'articleId'], ['citywarn_alerts', 'alertId']]) {
      const spec = INDEXES[name].find(([k]) => id in k);
      assert.ok(spec[1].unique, `${name} has one document per ${id}`);
      assert.ok(VALIDATORS[name].required.includes(id));
    }
    console.log('✓ Articles and alerts are described');
  }

  {
    const ttl = (name) => INDEXES[name].find(([, o]) => o && o.expireAfterSeconds === 0);
    assert.ok(ttl('market_listings') && ttl('local_posts'), 'adverts are removed when they expire');
    assert.ok(!ttl('company_requests') && !ttl('crew_groups'), 'nothing else is removed');
    console.log('✓ Only adverts expire');
  }

  {
    for (const name of ['social_posts', 'darkchat_messages', 'mail_messages', 'mail_entries']) {
      assert.ok(!INDEXES[name].some(([, o]) => o && 'expireAfterSeconds' in o), `${name} is never removed automatically`);
    }
    assert.ok(VALIDATORS.darkchat_messages.required.includes('actorCitizenId'), 'the database knows who wrote an anonymous message');
    assert.ok(!('password' in VALIDATORS.app_accounts.properties), 'only the hash is stored');
    console.log('✓ App accounts, social apps, DarkChat and Mail are described');
  }

  {
    const { required, properties } = VALIDATORS.dispatch_calls;
    for (const field of ['service', 'treatedAt', 'treatedBy', 'patient']) {
      assert.ok(field in properties && !required.includes(field), `${field} is optional so police calls stay valid`);
    }
    assert.deepStrictEqual(properties.service.enum, ['police', 'medical', 'dot']);
    assert.ok(INDEXES.dispatch_calls.some(([k]) => 'caller.robloxId' in k), 'a call made without a phone is found by account');
    console.log('✓ Medical calls and treatment are described');
  }

  {
    for (const [name, fields] of [['vehicle_impounds', ['department']], ['company_requests', ['coords', 'street', 'postal']]]) {
      const { required, properties } = VALIDATORS[name];
      for (const field of fields) {
        assert.ok(field in properties && !required.includes(field), `${name}.${field} is optional so old records stay valid`);
      }
    }
    assert.deepStrictEqual(VALIDATORS.vehicle_impounds.properties.department.enum, ['police', 'dot']);
    console.log('✓ DOT impounds and request locations are described');
  }

  {
    const added = {
      mdt_warrants: ['approvedBy', 'approvedAt', 'rejectedBy', 'rejectedAt'],
      mdt_jail_records: ['source', 'caseId', 'originalMonths', 'revisedBy', 'revisedAt'],
      fines: ['originalAmount', 'revisedBy', 'revisedAt', 'caseId', 'refundedAmount', 'refundedAt'],
    };
    for (const [name, fields] of Object.entries(added)) {
      const { required = [], properties } = VALIDATORS[name];
      for (const field of fields) {
        assert.ok(field in properties && !required.includes(field), `${name}.${field} is optional so old records stay valid`);
      }
    }
    assert.ok(!VALIDATORS.mdt_warrants.required, 'old warrants have no fixed shape');
    const perReport = INDEXES.mdt_warrants.filter(([k]) => JSON.stringify(k) === '{"reportId":1,"citizenId":1}');
    assert.deepStrictEqual(perReport.map(([, o]) => o.partialFilterExpression.status), ['ACTIVE', 'PENDING']);
    const open = INDEXES.court_cases.find(([k]) => 'reportId' in k)[1];
    assert.ok(open.unique && open.partialFilterExpression.status === 'open', 'one open case per report and defendant');
    assert.ok(INDEXES.court_cases.some(([k]) => 'lawyer.citizenId' in k), "a lawyer finds their clients' cases");
    console.log('✓ Court cases, warrant approval and revised sentences are described');
  }

  console.log('--- All schema tests passed ---');
}

runTests().catch((err) => {
  console.error('✗ Schema tests failed:', err);
  process.exit(1);
});
