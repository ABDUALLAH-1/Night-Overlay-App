/**
 * Avatar identity lock self-tests.
 *
 * Run with `npm run test:avatar`. The runner bundles this file with esbuild so
 * the tests exercise the exact same modules the backend (backend-standalone) uses
 * without adding a test framework or a TypeScript loader.
 */

import assert from 'node:assert/strict';
import {
  ASSET_CATEGORY_KEYS,
  IDENTITY_FIELD_KEYS,
  clearDraftFieldValue,
  createEmptyAvatarDraft,
  normalizeScale,
  setDraftAssetClassification,
  setDraftCategoryState,
  updateDraftFieldValue,
  type AvatarDraft,
  type AvatarFieldValue,
  type EnforcementPolicy,
  type IdentityFieldKey,
} from '../src/shared/avatar';
import {
  normalizeRobloxAvatar,
  sanitizeDraft,
  verifyAvatarDraft,
} from './helpers/avatar/normalize';
import { buildVerificationResult } from './helpers/avatar/verify';
import {
  AvatarStoreError,
  sanitizeDraftForUser,
} from './helpers/avatar/store';

let passed = 0;
const failures: Array<{ name: string; error: unknown }> = [];

function test(name: string, fn: () => void): void {
  try {
    fn();
    passed += 1;
    console.log(`ok - ${name}`);
  } catch (error) {
    failures.push({ name, error });
    console.error(`not ok - ${name}`);
  }
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

function setField(
  draft: AvatarDraft,
  key: IdentityFieldKey,
  value: AvatarFieldValue,
  status: AvatarDraft['properties'][IdentityFieldKey]['status'] = 'available',
  provenance: AvatarDraft['properties'][IdentityFieldKey]['provenance'] = 'manual'
): void {
  draft.properties[key] = {
    ...draft.properties[key],
    value,
    status,
    provenance,
    note: null,
  };
}

function lockOnly(draft: AvatarDraft, locked: IdentityFieldKey[]): void {
  const lockedSet = new Set(locked);
  for (const key of IDENTITY_FIELD_KEYS) {
    draft.properties[key].state = lockedSet.has(key) ? 'locked' : 'ignored';
  }
}

function unlockCategories(draft: AvatarDraft): void {
  for (const key of ASSET_CATEGORY_KEYS) {
    draft.categories[key] = {
      ...draft.categories[key],
      state: 'changeable',
      status: 'available',
      note: null,
    };
  }
}

function makeAsset(id: string, category: AvatarDraft['assets'][number]['category']) {
  return {
    assetId: id,
    name: null,
    assetTypeId: 42,
    assetTypeName: 'FaceAccessory',
    category,
    classification: 'changeable' as const,
    classificationSource: 'category' as const,
    provenance: 'manual' as const,
    source: 'manual' as const,
    note: null,
  };
}

function baselineDraft(): AvatarDraft {
  const draft = createEmptyAvatarDraft('42', 'manual');
  lockOnly(draft, []);
  unlockCategories(draft);
  draft.source.completeness.assets = true;
  draft.enforcementPolicy = 'warn';
  return draft;
}

function profileFor(draft: AvatarDraft, policy: EnforcementPolicy) {
  const now = new Date().toISOString();
  return {
    citizenId: '100',
    userId: '42',
    profileVersion: 1,
    characterName: 'Test Citizen',
    avatar: {
      ...draft,
      enforcementPolicy: policy,
      baselineCreatedAt: now,
      revision: 1,
    },
    createdAt: now,
    updatedAt: now,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Normalization
// ─────────────────────────────────────────────────────────────────────────────

const v4Response = {
  avatarModel: {
    scales: {
      height: 1.021,
      width: 0.95,
      head: 1,
      depth: 0.9,
      proportion: 0.5,
      bodyType: 0.2,
    },
    playerAvatarType: 1,
    bodyColors: {
      headColor: '#A1B2C3',
      torsoColor: '#112233',
      leftArmColor: '#445566',
      rightArmColor: '#778899',
      leftLegColor: '#AABBCC',
      rightLegColor: '#DDEEFF',
    },
    assets: [
      { id: 111, name: 'Head A', assetType: { id: 17, name: 'Head' } },
      { id: 222, name: 'Hair A', assetType: { id: 41, name: 'HairAccessory' } },
      { id: 333, name: 'Glasses', assetType: { id: 42, name: 'FaceAccessory' } },
      { id: 444, name: 'Idle A', assetType: { id: 51, name: 'IdleAnimation' } },
      { id: 555, name: 'Shirt A', assetType: { id: 11, name: 'Shirt' } },
    ],
  },
};

function normalizeV4() {
  return normalizeRobloxAvatar(v4Response, {
    userId: '42',
    source: 'roblox_v4',
    authMode: 'public',
    currentlyWearingAssetIds: [999, 555],
  });
}

test('v4 response normalizes body parts, hair, animations and hex colors', () => {
  const draft = normalizeV4();

  assert.equal(draft.properties.Head.value.kind, 'asset');
  assert.equal(
    draft.properties.Head.value.kind === 'asset' ? draft.properties.Head.value.assetId : null,
    '111'
  );
  assert.equal(
    draft.properties.HairAccessory.value.kind === 'asset'
      ? draft.properties.HairAccessory.value.assetId
      : null,
    '222'
  );
  assert.equal(
    draft.properties.IdleAnimation.value.kind === 'animation'
      ? draft.properties.IdleAnimation.value.assetId
      : null,
    '444'
  );
  assert.equal(
    draft.properties.HeadColor.value.kind === 'color' ? draft.properties.HeadColor.value.hex : null,
    '#A1B2C3'
  );
  assert.equal(
    draft.properties.HeightScale.value.kind === 'scale' ? draft.properties.HeightScale.value.value : null,
    1.021
  );
  assert.equal(
    draft.properties.PlayerAvatarType.value.kind === 'avatar_type'
      ? draft.properties.PlayerAvatarType.value.value
      : null,
    1
  );
  assert.equal(draft.properties.Head.provenance, 'roblox_api');
  assert.equal(draft.source.completeness.bodyColors, true);
  assert.equal(draft.source.completeness.scales, true);
  assert.equal(draft.source.completeness.avatarType, true);
  assert.equal(draft.source.completeness.assets, true);
});

test('v4 accessories are categorized from verified asset type IDs', () => {
  const draft = normalizeV4();
  const glasses = draft.assets.find((asset) => asset.assetId === '333');
  const shirt = draft.assets.find((asset) => asset.assetId === '555');

  assert.equal(glasses?.category, 'FaceAccessory');
  assert.equal(glasses?.classification, 'changeable');
  assert.equal(shirt?.category, 'Shirt');
  assert.equal(shirt?.classification, 'changeable');
});

test('currently-wearing adds unknown placeholders without fabricating a type', () => {
  const draft = normalizeV4();
  const placeholder = draft.assets.find((asset) => asset.assetId === '999');

  assert.equal(placeholder?.category, 'unknown');
  assert.equal(placeholder?.classification, 'ignored');
  assert.equal(placeholder?.source, 'currently_wearing');
  assert.equal(placeholder?.assetTypeId, null);
  assert.ok(draft.source.warnings.some((warning) => warning.includes('999')));
  // 555 was already present in the detailed response, so it is not duplicated.
  assert.equal(draft.assets.filter((asset) => asset.assetId === '555').length, 1);
});

test('numeric legacy body colors remain unavailable instead of being guessed', () => {
  const draft = normalizeRobloxAvatar(
    {
      avatar: {
        bodyColors: {
          headColor: 194,
          torsoColor: '#112233',
          leftArmColor: '#445566',
          rightArmColor: '#778899',
          leftLegColor: '#AABBCC',
          rightLegColor: '#DDEEFF',
        },
      },
    },
    { userId: '42', source: 'roblox_v2', authMode: 'public' }
  );

  assert.equal(draft.properties.HeadColor.status, 'unavailable');
  assert.equal(draft.properties.HeadColor.value.kind, 'color');
  assert.equal(draft.properties.HeadColor.value.kind === 'color' ? draft.properties.HeadColor.value.hex : null, null);
  assert.ok((draft.properties.HeadColor.note ?? '').includes('numeric color 194'));
  assert.equal(draft.properties.TorsoColor.status, 'available');
});

test('scale normalization uses per-field bounds instead of a global 0-1 limit', () => {
  assert.equal(normalizeScale(1.021, 'HeightScale'), 1.021);
  assert.equal(normalizeScale(1.3, 'WidthScale'), 1.3);
  assert.equal(normalizeScale(1.3, 'BodyTypeScale'), null);
  assert.equal(normalizeScale(-0.1, 'HeightScale'), null);
  assert.equal(normalizeScale(0.5, 'ProportionScale'), 0.5);
});

test('duplicate hair keeps the first as hair and marks the extra unclassified', () => {
  const draft = normalizeRobloxAvatar(
    {
      avatarModel: {
        assets: [
          { id: 222, assetType: { id: 41, name: 'HairAccessory' } },
          { id: 223, assetType: { id: 41, name: 'HairAccessory' } },
        ],
      },
    },
    { userId: '42', source: 'roblox_v4', authMode: 'public' }
  );

  assert.equal(
    draft.properties.HairAccessory.value.kind === 'asset'
      ? draft.properties.HairAccessory.value.assetId
      : null,
    '222'
  );
  const extra = draft.assets.find((asset) => asset.assetId === '223');
  assert.equal(extra?.category, 'unknown');
  assert.equal(extra?.classification, 'ignored');
  assert.ok(draft.source.warnings.some((warning) => warning.includes('Multiple HairAccessory')));
});

test('missing asset arrays make locked categories unable to verify', () => {
  const draft = normalizeRobloxAvatar(
    { avatarModel: { bodyColors: {}, scales: {} } },
    { userId: '42', source: 'roblox_v1', authMode: 'public' }
  );

  assert.equal(draft.source.completeness.assets, false);
  for (const category of ASSET_CATEGORY_KEYS) {
    assert.equal(draft.categories[category].status, 'unavailable');
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// Classification and draft sanitization
// ─────────────────────────────────────────────────────────────────────────────

test('explicit per-asset classification overrides category defaults', () => {
  const draft = normalizeV4();
  const explicit = setDraftAssetClassification(draft, '333', 'locked');
  const glasses = explicit.assets.find((asset) => asset.assetId === '333');

  assert.ok(explicit.lockedAccessoryIds.includes('333'));
  assert.equal(glasses?.classification, 'locked');
  assert.equal(glasses?.classificationSource, 'explicit');
});

test('per-asset classification wins over a later category default', () => {
  const draft = normalizeV4();
  const categoryLocked = setDraftCategoryState(draft, 'FaceAccessory', 'locked');
  const explicitChangeable = setDraftAssetClassification(categoryLocked, '333', 'changeable');
  const glasses = explicitChangeable.assets.find((asset) => asset.assetId === '333');

  assert.equal(glasses?.classification, 'changeable');
  assert.equal(glasses?.classificationSource, 'explicit');
  assert.ok(explicitChangeable.changeableAccessoryIds.includes('333'));
});

test('sanitizeDraft rejects an asset classified in two lists', () => {
  const draft = normalizeV4();
  assert.throws(
    () =>
      sanitizeDraft(
        {
          ...draft,
          lockedAccessoryIds: ['333'],
          ignoredAccessoryIds: ['333'],
        },
        { userId: '42' }
      ),
    (error: unknown) =>
      error instanceof Error &&
      'code' in error &&
      (error as { code?: string }).code === 'invalid_classification'
  );
});

test('sanitizeDraft drops unknown asset IDs from classification lists', () => {
  const draft = normalizeV4();
  const sanitized = sanitizeDraft(
    { ...draft, lockedAccessoryIds: ['333', '999999'] },
    { userId: '42' }
  );

  assert.deepEqual(sanitized.lockedAccessoryIds, ['333']);
});

test('manual beard and scar lists survive sanitization as explicit internal fields', () => {
  const draft = normalizeV4();
  const withBeard = updateDraftFieldValue(draft, 'BeardAccessory', {
    kind: 'asset_list',
    assetIds: ['777'],
    names: { '777': 'Beard A' },
  });
  const sanitized = sanitizeDraft(withBeard, { userId: '42' });

  assert.equal(sanitized.properties.BeardAccessory.value.kind, 'asset_list');
  assert.deepEqual(
    sanitized.properties.BeardAccessory.value.kind === 'asset_list'
      ? sanitized.properties.BeardAccessory.value.assetIds
      : [],
    ['777']
  );
  assert.equal(sanitized.properties.BeardAccessory.status, 'manual');
  assert.equal(sanitized.properties.BeardAccessory.provenance, 'manual');
});

test('clearing an asset-list field is an explicit confirmed none', () => {
  const draft = normalizeV4();
  const withScar = updateDraftFieldValue(draft, 'ScarAccessory', {
    kind: 'asset_list',
    assetIds: ['888'],
    names: {},
  });
  const cleared = clearDraftFieldValue(withScar, 'ScarAccessory');

  assert.equal(cleared.properties.ScarAccessory.value.kind, 'asset_list');
  assert.deepEqual(
    cleared.properties.ScarAccessory.value.kind === 'asset_list'
      ? cleared.properties.ScarAccessory.value.assetIds
      : ['unexpected'],
    []
  );
  assert.equal(cleared.properties.ScarAccessory.status, 'manual');
});

// ─────────────────────────────────────────────────────────────────────────────
// Verification
// ─────────────────────────────────────────────────────────────────────────────

test('matching locked fields produce a match with no differences', () => {
  const expected = baselineDraft();
  setField(expected, 'Head', {
    kind: 'asset',
    assetId: '111',
    name: null,
    assetTypeId: 17,
    assetTypeName: 'Head',
  });
  setField(expected, 'HeadColor', { kind: 'color', hex: '#A1B2C3', raw: '#A1B2C3' });
  setField(expected, 'HeightScale', { kind: 'scale', value: 0.5 });
  setField(expected, 'PlayerAvatarType', { kind: 'avatar_type', value: 1, label: null });
  lockOnly(expected, ['Head', 'HeadColor', 'HeightScale', 'PlayerAvatarType']);

  const outcome = verifyAvatarDraft(expected, clone(expected));

  assert.equal(outcome.status, 'match');
  assert.equal(outcome.differences.length, 0);
  assert.equal(outcome.unableToVerify.length, 0);
  assert.deepEqual(
    [...outcome.matchedKeys].sort(),
    ['Head', 'HeadColor', 'HeightScale', 'PlayerAvatarType']
  );
});

test('scale comparisons use a numeric tolerance of 0.005', () => {
  const expected = baselineDraft();
  setField(expected, 'HeightScale', { kind: 'scale', value: 0.5 });
  lockOnly(expected, ['HeightScale']);

  const within = clone(expected);
  setField(within, 'HeightScale', { kind: 'scale', value: 0.504 });
  assert.equal(verifyAvatarDraft(expected, within).status, 'match');

  const outside = clone(expected);
  setField(outside, 'HeightScale', { kind: 'scale', value: 0.51 });
  const outcome = verifyAvatarDraft(expected, outside);
  assert.equal(outcome.status, 'mismatch');
  assert.equal(outcome.differences[0]?.key, 'HeightScale');
  assert.equal(outcome.differences[0]?.expected, '0.5000');
  assert.equal(outcome.differences[0]?.current, '0.5100');
});

test('a confirmed asset mismatch reports exact expected and current values', () => {
  const expected = baselineDraft();
  setField(expected, 'Head', {
    kind: 'asset',
    assetId: '111',
    name: null,
    assetTypeId: 17,
    assetTypeName: 'Head',
  });
  lockOnly(expected, ['Head']);

  const current = clone(expected);
  setField(current, 'Head', {
    kind: 'asset',
    assetId: '222',
    name: null,
    assetTypeId: 17,
    assetTypeName: 'Head',
  });

  const outcome = verifyAvatarDraft(expected, current);
  assert.equal(outcome.status, 'mismatch');
  assert.equal(outcome.differences[0]?.key, 'Head');
  assert.equal(outcome.differences[0]?.expected, '111');
  assert.equal(outcome.differences[0]?.current, '222');
});

test('unavailable current values are reported as unable, never as changes', () => {
  const expected = baselineDraft();
  setField(expected, 'Head', {
    kind: 'asset',
    assetId: '111',
    name: null,
    assetTypeId: 17,
    assetTypeName: 'Head',
  });
  setField(expected, 'HeadColor', { kind: 'color', hex: '#A1B2C3', raw: '#A1B2C3' });
  lockOnly(expected, ['Head', 'HeadColor']);

  const current = clone(expected);
  current.properties.HeadColor = {
    ...current.properties.HeadColor,
    value: { kind: 'color', hex: null, raw: null },
    status: 'unavailable',
    provenance: 'unknown',
    note: 'Roblox did not return this body color.',
  };

  const outcome = verifyAvatarDraft(expected, current);
  assert.equal(outcome.status, 'partial');
  assert.equal(outcome.differences.length, 0);
  assert.equal(outcome.unableToVerify.length, 1);
  assert.equal(outcome.unableToVerify[0]?.key, 'HeadColor');
});

test('an entirely unavailable baseline is unavailable, not a mismatch', () => {
  const expected = baselineDraft();
  setField(expected, 'HeadColor', { kind: 'color', hex: null, raw: null }, 'unavailable', 'unknown');
  lockOnly(expected, ['HeadColor']);

  const current = clone(expected);
  const outcome = verifyAvatarDraft(expected, current);
  assert.equal(outcome.status, 'unavailable');
  assert.equal(outcome.differences.length, 0);
});

test('locked accessory categories compare unordered normalized sets', () => {
  const expected = baselineDraft();
  expected.assets.push(makeAsset('333', 'FaceAccessory'), makeAsset('334', 'FaceAccessory'));
  expected.categories.FaceAccessory = {
    ...expected.categories.FaceAccessory,
    state: 'locked',
    status: 'available',
  };

  const current = clone(expected);
  current.assets.reverse();
  const matching = verifyAvatarDraft(expected, current);
  assert.equal(matching.status, 'match');
  assert.ok(matching.matchedKeys.includes('category:FaceAccessory'));

  const extra = clone(expected);
  extra.assets.push(makeAsset('335', 'FaceAccessory'));
  const added = verifyAvatarDraft(expected, extra);
  assert.equal(added.status, 'mismatch');
  assert.equal(added.differences[0]?.key, 'category:FaceAccessory');
  assert.equal(added.differences[0]?.expected, '333, 334');
  assert.equal(added.differences[0]?.current, '333, 334, 335');
});

test('changeable accessories may be added without a mismatch', () => {
  const expected = baselineDraft();
  // A verification needs at least one locked field to check; accessories in a
  // changeable category are intentionally excluded from the comparison.
  setField(expected, 'Head', {
    kind: 'asset',
    assetId: '111',
    name: null,
    assetTypeId: 17,
    assetTypeName: 'Head',
  });
  lockOnly(expected, ['Head']);
  expected.assets.push(makeAsset('333', 'FaceAccessory'));
  expected.categories.FaceAccessory = {
    ...expected.categories.FaceAccessory,
    state: 'changeable',
    status: 'available',
  };

  const current = clone(expected);
  current.assets.push(makeAsset('999', 'HatAccessory'));
  current.assets.push(makeAsset('888', 'FaceAccessory'));

  const outcome = verifyAvatarDraft(expected, current);
  assert.equal(outcome.status, 'match');
  assert.equal(outcome.differences.length, 0);
});

test('explicitly locked asset IDs are checked even in changeable categories', () => {
  const expected = baselineDraft();
  expected.lockedAccessoryIds = ['333'];
  expected.assets.push(makeAsset('333', 'FaceAccessory'));

  const current = clone(expected);
  current.assets = current.assets.filter((asset) => asset.assetId !== '333');

  const outcome = verifyAvatarDraft(expected, current);
  assert.equal(outcome.status, 'mismatch');
  assert.equal(outcome.differences[0]?.key, 'asset:333');
  assert.equal(outcome.differences[0]?.expected, '333');
  assert.equal(outcome.differences[0]?.current, 'Not worn');
});

test('an incomplete asset list never reports a locked asset as removed', () => {
  const expected = baselineDraft();
  expected.lockedAccessoryIds = ['333'];
  expected.assets.push(makeAsset('333', 'FaceAccessory'));

  const current = clone(expected);
  current.assets = [];
  current.source.completeness.assets = false;

  const outcome = verifyAvatarDraft(expected, current);
  assert.equal(outcome.status, 'unavailable');
  assert.equal(outcome.differences.length, 0);
  assert.equal(outcome.unableToVerify[0]?.key, 'asset:333');
});

test('beard and scar asset lists are compared exactly', () => {
  const expected = baselineDraft();
  setField(expected, 'BeardAccessory', {
    kind: 'asset_list',
    assetIds: ['777'],
    names: {},
  });
  lockOnly(expected, ['BeardAccessory']);

  const current = clone(expected);
  setField(current, 'BeardAccessory', { kind: 'asset_list', assetIds: [], names: {} });
  const outcome = verifyAvatarDraft(expected, current);
  assert.equal(outcome.status, 'mismatch');
  assert.equal(outcome.differences[0]?.key, 'BeardAccessory');
  assert.equal(outcome.differences[0]?.expected, '777');
  assert.equal(outcome.differences[0]?.current, 'None');
});

test('an explicit empty beard assertion catches a newly added beard', () => {
  const expected = baselineDraft();
  setField(expected, 'BeardAccessory', { kind: 'asset_list', assetIds: [], names: {} });
  lockOnly(expected, ['BeardAccessory']);

  const current = clone(expected);
  setField(current, 'BeardAccessory', {
    kind: 'asset_list',
    assetIds: ['777'],
    names: {},
  });

  const outcome = verifyAvatarDraft(expected, current);
  assert.equal(outcome.status, 'mismatch');
  assert.equal(outcome.differences[0]?.key, 'BeardAccessory');
});

// ─────────────────────────────────────────────────────────────────────────────
// Enforcement
// ─────────────────────────────────────────────────────────────────────────────

function mismatchResult(policy: EnforcementPolicy) {
  const expected = baselineDraft();
  setField(expected, 'Head', {
    kind: 'asset',
    assetId: '111',
    name: null,
    assetTypeId: 17,
    assetTypeName: 'Head',
  });
  lockOnly(expected, ['Head']);

  const current = clone(expected);
  setField(current, 'Head', {
    kind: 'asset',
    assetId: '222',
    name: null,
    assetTypeId: 17,
    assetTypeName: 'Head',
  });

  return buildVerificationResult({
    profile: profileFor(expected, policy),
    current,
    fetch: { ok: true, source: 'roblox_v4', authMode: 'public', warnings: [] },
  });
}

test('warn policy allows continuing after reviewing confirmed differences', () => {
  const result = mismatchResult('warn');
  assert.equal(result.status, 'mismatch');
  assert.equal(result.enforcement.canContinue, true);
  assert.equal(result.enforcement.requiresReview, false);
  assert.equal(result.summary.mismatched, 1);
});

test('block policy blocks entry on confirmed differences', () => {
  const result = mismatchResult('block');
  assert.equal(result.enforcement.canContinue, false);
  assert.equal(result.enforcement.requiresReview, false);
});

test('review policy blocks entry and records that review is required', () => {
  const result = mismatchResult('review');
  assert.equal(result.enforcement.canContinue, false);
  assert.equal(result.enforcement.requiresReview, true);
});

test('unavailable verification never blocks under any policy', () => {
  const expected = baselineDraft();
  setField(expected, 'HeadColor', { kind: 'color', hex: null, raw: null }, 'unavailable', 'unknown');
  lockOnly(expected, ['HeadColor']);

  for (const policy of ['warn', 'block', 'review'] as EnforcementPolicy[]) {
    const result = buildVerificationResult({
      profile: profileFor(expected, policy),
      current: clone(expected),
      fetch: {
        ok: true,
        source: 'roblox_v4',
        authMode: 'public',
        warnings: ['body colors unavailable'],
      },
    });
    assert.equal(result.status, 'unavailable');
    assert.equal(result.differences.length, 0);
    assert.equal(result.enforcement.canContinue, true);
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// Store validation
// ─────────────────────────────────────────────────────────────────────────────

test('store rejects a draft that claims another Roblox account', () => {
  const draft = createEmptyAvatarDraft('999', 'manual');
  assert.throws(
    () => sanitizeDraftForUser(draft, '42', '100'),
    (error: unknown) =>
      error instanceof AvatarStoreError && error.code === 'forbidden'
  );
});

test('store accepts a matching draft and keeps the server-side user ID', () => {
  const draft = createEmptyAvatarDraft('42', 'manual');
  const sanitized = sanitizeDraftForUser(draft, '42', '100');
  assert.equal(sanitized.userId, '42');
  assert.equal(sanitized.creationMethod, 'manual');
});

test('store rejects an invalid enforcement policy instead of silently defaulting', () => {
  const draft = {
    ...createEmptyAvatarDraft('42', 'manual'),
    enforcementPolicy: 'nonsense',
  };
  assert.throws(
    () => sanitizeDraftForUser(draft, '42', '100'),
    (error: unknown) =>
      error instanceof AvatarStoreError && error.code === 'invalid_request'
  );
});

test('store maps duplicate classifications to a client error', () => {
  const draft = normalizeV4();
  assert.throws(
    () =>
      sanitizeDraftForUser(
        {
          ...draft,
          lockedAccessoryIds: ['333'],
          ignoredAccessoryIds: ['333'],
        },
        '42',
        '100'
      ),
    (error: unknown) =>
      error instanceof AvatarStoreError && error.code === 'invalid_classification'
  );
});

test('store rejects a missing citizen ID', () => {
  const draft = createEmptyAvatarDraft('42', 'manual');
  assert.throws(
    () => sanitizeDraftForUser(draft, '42', ''),
    (error: unknown) =>
      error instanceof AvatarStoreError && error.code === 'invalid_request'
  );
});

// ─────────────────────────────────────────────────────────────────────────────
// Report
// ─────────────────────────────────────────────────────────────────────────────

if (failures.length > 0) {
  console.error(`\n${failures.length} avatar test(s) failed:`);
  for (const failure of failures) {
    console.error(`\n${failure.name}`);
    console.error(failure.error);
  }
  process.exitCode = 1;
} else {
  console.log(`\nAll ${passed} avatar identity lock tests passed.`);
}
