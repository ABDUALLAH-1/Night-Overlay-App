// ============================================================
// NightOS Avatar Identity Lock - Verification & Enforcement Engine
// Compares live Roblox avatar drafts against baseline profiles
// ============================================================

import {
  ASSET_CATEGORY_KEYS,
  IDENTITY_FIELD_DEFINITIONS,
  IDENTITY_FIELD_KEYS,
} from '../../../../src/shared/avatar.ts';

const SCALE_TOLERANCE = 0.005;

/**
 * Compares an expected baseline AvatarDraft with a current live AvatarDraft
 */
export function verifyDraftComparison(expected, current) {
  const differences = [];
  const unableToVerify = [];
  const matchedKeys = [];

  let totalLockedEvaluations = 0;
  let totalAvailableChecks = 0;

  // 1. Compare Locked Identity Properties
  for (const key of IDENTITY_FIELD_KEYS) {
    const expProp = expected.properties?.[key];
    if (expProp?.state !== 'locked') continue;

    totalLockedEvaluations++;
    const curProp = current.properties?.[key];
    const def = IDENTITY_FIELD_DEFINITIONS[key];

    // If expected property itself is marked unavailable in baseline
    if (expProp.status === 'unavailable') {
      unableToVerify.push({
        key,
        label: def?.label || key,
        reason: expProp.note || 'Baseline value is unavailable.',
      });
      continue;
    }

    // If live property is unavailable
    if (!curProp || curProp.status === 'unavailable') {
      unableToVerify.push({
        key,
        label: def?.label || key,
        reason: curProp?.note || 'Current value is unavailable from Roblox.',
      });
      continue;
    }

    totalAvailableChecks++;

    // Value Comparisons by Kind
    const kind = expProp.value?.kind;
    if (kind === 'asset') {
      const expId = String(expProp.value.assetId || '');
      const curId = String(curProp.value?.assetId || '');
      if (expId !== curId) {
        differences.push({ key, label: def?.label || key, expected: expId, current: curId });
      } else {
        matchedKeys.push(key);
      }
    } else if (kind === 'color') {
      const expHex = String(expProp.value.hex || '').toUpperCase();
      const curHex = String(curProp.value?.hex || '').toUpperCase();
      if (!expHex || !curHex || expHex !== curHex) {
        differences.push({ key, label: def?.label || key, expected: expHex || 'None', current: curHex || 'None' });
      } else {
        matchedKeys.push(key);
      }
    } else if (kind === 'scale') {
      const expVal = Number(expProp.value.value ?? 1);
      const curVal = Number(curProp.value?.value ?? 1);
      if (Math.abs(expVal - curVal) > SCALE_TOLERANCE) {
        differences.push({
          key,
          label: def?.label || key,
          expected: expVal.toFixed(4),
          current: curVal.toFixed(4),
        });
      } else {
        matchedKeys.push(key);
      }
    } else if (kind === 'avatar_type') {
      const expType = Number(expProp.value.value);
      const curType = Number(curProp.value?.value);
      if (expType !== curType) {
        differences.push({
          key,
          label: def?.label || key,
          expected: String(expType),
          current: String(curType),
        });
      } else {
        matchedKeys.push(key);
      }
    } else if (kind === 'animation') {
      const expId = String(expProp.value.assetId || '');
      const curId = String(curProp.value?.assetId || '');
      if (expId !== curId) {
        differences.push({ key, label: def?.label || key, expected: expId, current: curId });
      } else {
        matchedKeys.push(key);
      }
    } else if (kind === 'asset_list') {
      const expList = [...(expProp.value.assetIds || [])].sort();
      const curList = [...(curProp.value?.assetIds || [])].sort();
      const expStr = expList.length > 0 ? expList.join(', ') : 'None';
      const curStr = curList.length > 0 ? curList.join(', ') : 'None';
      if (expList.join(',') !== curList.join(',')) {
        differences.push({ key, label: def?.label || key, expected: expStr, current: curStr });
      } else {
        matchedKeys.push(key);
      }
    }
  }

  // 2. Compare Locked Accessory Categories
  for (const cat of ASSET_CATEGORY_KEYS) {
    const expCat = expected.categories?.[cat];
    if (expCat?.state !== 'locked') continue;

    totalLockedEvaluations++;

    if (current.source?.completeness?.assets === false) {
      unableToVerify.push({
        key: `category:${cat}`,
        label: cat,
        reason: 'Current assets list is incomplete or unavailable.',
      });
      continue;
    }

    totalAvailableChecks++;
    const expAssets = (expected.assets || [])
      .filter((a) => a.category === cat)
      .map((a) => String(a.assetId))
      .sort();
    const curAssets = (current.assets || [])
      .filter((a) => a.category === cat)
      .map((a) => String(a.assetId))
      .sort();

    const expStr = expAssets.join(', ');
    const curStr = curAssets.join(', ');

    if (expAssets.join(',') !== curAssets.join(',')) {
      differences.push({
        key: `category:${cat}`,
        label: cat,
        expected: expStr,
        current: curStr,
      });
    } else {
      matchedKeys.push(`category:${cat}`);
    }
  }

  // 3. Compare Explicitly Locked Accessory IDs
  const explicitlyLocked = expected.lockedAccessoryIds || [];
  for (const assetId of explicitlyLocked) {
    const sId = String(assetId);
    totalLockedEvaluations++;

    if (current.source?.completeness?.assets === false) {
      unableToVerify.push({
        key: `asset:${sId}`,
        label: `Asset ${sId}`,
        reason: 'Current assets list is incomplete or unavailable.',
      });
      continue;
    }

    totalAvailableChecks++;
    const isWorn = (current.assets || []).some((a) => String(a.assetId) === sId);
    if (!isWorn) {
      differences.push({
        key: `asset:${sId}`,
        label: `Asset ${sId}`,
        expected: sId,
        current: 'Not worn',
      });
    } else {
      matchedKeys.push(`asset:${sId}`);
    }
  }

  // Calculate Overall Status
  let status = 'match';
  if (totalLockedEvaluations === 0) {
    status = 'match';
  } else if (differences.length > 0) {
    status = 'mismatch';
  } else if (unableToVerify.length > 0) {
    status = totalAvailableChecks === 0 ? 'unavailable' : 'partial';
  }

  return {
    status,
    differences,
    unableToVerify,
    matchedKeys,
  };
}

/**
 * Builds the complete verification and enforcement decision
 */
export function buildVerificationResult({ profile, current, fetch: fetchInfo }) {
  const baselineAvatar = profile?.avatar;
  const policy = baselineAvatar?.enforcementPolicy || 'warn';

  const comparison = verifyDraftComparison(baselineAvatar, current);

  let enforcement;
  if (comparison.status === 'unavailable') {
    enforcement = {
      canContinue: true,
      requiresReview: false,
      reason: 'unavailable',
      message: 'Avatar service was unable to verify all locked properties.',
    };
  } else if (comparison.status === 'match') {
    enforcement = {
      canContinue: true,
      requiresReview: false,
      reason: 'match',
      message: 'Avatar matches character identity baseline.',
    };
  } else if (comparison.status === 'mismatch') {
    if (policy === 'warn') {
      enforcement = {
        canContinue: true,
        requiresReview: false,
        reason: 'warn',
        message: 'Avatar differences detected under warning policy.',
      };
    } else if (policy === 'block') {
      enforcement = {
        canContinue: false,
        requiresReview: false,
        reason: 'block',
        message: 'Avatar differences detected. Entry is blocked under strict lock policy.',
      };
    } else if (policy === 'review') {
      enforcement = {
        canContinue: false,
        requiresReview: true,
        reason: 'review',
        message: 'Avatar differences detected. Manual staff review required.',
      };
    } else {
      enforcement = { canContinue: true, requiresReview: false };
    }
  } else {
    // partial
    enforcement = {
      canContinue: true,
      requiresReview: false,
      reason: 'partial',
      message: 'Avatar partially verified.',
    };
  }

  return {
    status: comparison.status,
    enforcement,
    summary: {
      matched: comparison.matchedKeys.length,
      mismatched: comparison.differences.length,
      unable: comparison.unableToVerify.length,
    },
    differences: comparison.differences,
    unableToVerify: comparison.unableToVerify,
    matchedKeys: comparison.matchedKeys,
  };
}
