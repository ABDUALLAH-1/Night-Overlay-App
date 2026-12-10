// ============================================================
// NightOS Avatar Identity Lock - Normalization Engine
// Normalizes Roblox v4/v2/v1 avatar responses & sanitizes drafts
// ============================================================

import {
  ASSET_CATEGORY_KEYS,
  ACCESSORY_ASSET_TYPE_TO_CATEGORY,
  ANIMATION_ASSET_TYPE_TO_FIELD,
  BODY_PART_ASSET_TYPE_TO_FIELD,
  HAIR_ASSET_TYPE_ID,
  createEmptyAvatarDraft,
  normalizeScale,
} from '../../../../src/shared/avatar.ts';

const COLOR_FIELD_MAP = {
  headColor: 'HeadColor',
  torsoColor: 'TorsoColor',
  leftArmColor: 'LeftArmColor',
  rightArmColor: 'RightArmColor',
  leftLegColor: 'LeftLegColor',
  rightLegColor: 'RightLegColor',
};

const SCALE_FIELD_MAP = {
  height: 'HeightScale',
  width: 'WidthScale',
  depth: 'DepthScale',
  head: 'HeadScale',
  proportion: 'ProportionScale',
  bodyType: 'BodyTypeScale',
};

/**
 * Normalizes raw Roblox avatar data into canonical AvatarDraft
 */
export function normalizeRobloxAvatar(raw, options = {}) {
  const userId = String(options.userId || '1');
  const source = options.source || 'unknown';
  const authMode = options.authMode || 'public';
  const currentlyWearing = options.currentlyWearingAssetIds || [];

  const draft = createEmptyAvatarDraft(userId, 'imported');
  draft.source.source = source;
  draft.source.authMode = authMode;
  draft.source.rawSource = raw;

  const model = raw?.avatarModel || raw?.avatar || raw || {};

  // 1. Process Scales
  const scales = model.scales || raw?.scales;
  if (scales && typeof scales === 'object') {
    let scaleCount = 0;
    for (const [key, fieldKey] of Object.entries(SCALE_FIELD_MAP)) {
      if (scales[key] !== undefined && scales[key] !== null) {
        const val = Number(scales[key]);
        const normalized = normalizeScale(val, fieldKey);
        if (normalized !== null) {
          draft.properties[fieldKey] = {
            ...draft.properties[fieldKey],
            value: { kind: 'scale', value: normalized },
            status: 'available',
            provenance: 'roblox_api',
            note: null,
          };
          scaleCount++;
        } else {
          draft.properties[fieldKey] = {
            ...draft.properties[fieldKey],
            value: { kind: 'scale', value: null },
            status: 'unavailable',
            provenance: 'unknown',
            note: `Scale value ${val} outside valid range.`,
          };
        }
      }
    }
    draft.source.completeness.scales = scaleCount > 0;
  } else {
    draft.source.completeness.scales = false;
  }

  // 2. Process PlayerAvatarType
  const avatarType = model.playerAvatarType ?? raw?.playerAvatarType;
  if (avatarType !== undefined && avatarType !== null) {
    const num = Number(avatarType);
    draft.properties.PlayerAvatarType = {
      ...draft.properties.PlayerAvatarType,
      value: { kind: 'avatar_type', value: num, label: null },
      status: 'available',
      provenance: 'roblox_api',
      note: null,
    };
    draft.source.completeness.avatarType = true;
  } else {
    draft.source.completeness.avatarType = false;
  }

  // 3. Process Body Colors
  const bodyColors = model.bodyColors || raw?.bodyColors;
  if (bodyColors && typeof bodyColors === 'object') {
    let validHexCount = 0;
    for (const [colorProp, fieldKey] of Object.entries(COLOR_FIELD_MAP)) {
      const val = bodyColors[colorProp];
      if (val !== undefined && val !== null) {
        if (typeof val === 'string' && val.startsWith('#')) {
          draft.properties[fieldKey] = {
            ...draft.properties[fieldKey],
            value: { kind: 'color', hex: val.toUpperCase(), raw: val },
            status: 'available',
            provenance: 'roblox_api',
            note: null,
          };
          validHexCount++;
        } else if (typeof val === 'number') {
          // Numeric legacy colors remain unavailable
          draft.properties[fieldKey] = {
            ...draft.properties[fieldKey],
            value: { kind: 'color', hex: null, raw: String(val) },
            status: 'unavailable',
            provenance: 'unknown',
            note: `Unable to verify numeric color ${val}; hex required.`,
          };
        } else {
          draft.properties[fieldKey] = {
            ...draft.properties[fieldKey],
            value: { kind: 'color', hex: null, raw: String(val) },
            status: 'unavailable',
            provenance: 'unknown',
            note: 'Invalid color format returned by Roblox.',
          };
        }
      } else {
        draft.properties[fieldKey] = {
          ...draft.properties[fieldKey],
          value: { kind: 'color', hex: null, raw: null },
          status: 'unavailable',
          provenance: 'unknown',
          note: null,
        };
      }
    }
    draft.source.completeness.bodyColors = validHexCount === 6;
  } else {
    draft.source.completeness.bodyColors = false;
  }

  // 4. Process Assets
  const assetsArray = model.assets || raw?.assets;
  if (Array.isArray(assetsArray)) {
    draft.source.completeness.assets = true;
    const seenHair = [];

    for (const item of assetsArray) {
      const id = String(item.id || item.assetId);
      const name = item.name || null;
      const typeId = item.assetType?.id ?? item.assetTypeId;
      const typeName = item.assetType?.name ?? item.assetTypeName ?? 'Unknown';

      // Body parts (Head, Face, Torso, Arms, Legs)
      if (typeId === 17 || typeName === 'Head') {
        draft.properties.Head = {
          ...draft.properties.Head,
          value: {
            kind: 'asset',
            assetId: id,
            name,
            assetTypeId: typeId || 17,
            assetTypeName: 'Head',
          },
          status: 'available',
          provenance: 'roblox_api',
          note: null,
        };
        continue;
      }
      if (BODY_PART_ASSET_TYPE_TO_FIELD[typeId]) {
        const fieldKey = BODY_PART_ASSET_TYPE_TO_FIELD[typeId];
        draft.properties[fieldKey] = {
          ...draft.properties[fieldKey],
          value: {
            kind: 'asset',
            assetId: id,
            name,
            assetTypeId: typeId,
            assetTypeName: typeName,
          },
          status: 'available',
          provenance: 'roblox_api',
          note: null,
        };
        continue;
      }

      // Hair accessory
      if (typeId === HAIR_ASSET_TYPE_ID || typeName === 'HairAccessory') {
        if (seenHair.length === 0) {
          seenHair.push(id);
          draft.properties.HairAccessory = {
            ...draft.properties.HairAccessory,
            value: {
              kind: 'asset',
              assetId: id,
              name,
              assetTypeId: typeId || 41,
              assetTypeName: 'HairAccessory',
            },
            status: 'available',
            provenance: 'roblox_api',
            note: null,
          };
          continue;
        } else {
          seenHair.push(id);
          draft.source.warnings.push(`Multiple HairAccessory items detected; asset ${id} classified as unknown.`);
          draft.assets.push({
            assetId: id,
            name,
            assetTypeId: typeId || null,
            assetTypeName: typeName,
            category: 'unknown',
            classification: 'ignored',
            classificationSource: 'default',
            provenance: 'roblox_api',
            source: 'v4',
            note: 'Duplicate hair accessory.',
          });
          continue;
        }
      }

      // Animations
      if (ANIMATION_ASSET_TYPE_TO_FIELD[typeId]) {
        const fieldKey = ANIMATION_ASSET_TYPE_TO_FIELD[typeId];
        draft.properties[fieldKey] = {
          ...draft.properties[fieldKey],
          value: {
            kind: 'animation',
            assetId: id,
            name,
            assetTypeId: typeId,
            assetTypeName: typeName,
          },
          status: 'available',
          provenance: 'roblox_api',
          note: null,
        };
        continue;
      }

      // General accessory category mapping
      const category = ACCESSORY_ASSET_TYPE_TO_CATEGORY[typeId] || (ASSET_CATEGORY_KEYS.includes(typeName) ? typeName : 'unknown');
      draft.assets.push({
        assetId: id,
        name,
        assetTypeId: typeId || null,
        assetTypeName: typeName,
        category,
        classification: 'changeable',
        classificationSource: 'category',
        provenance: 'roblox_api',
        source: 'v4',
        note: null,
      });
    }
  } else {
    draft.source.completeness.assets = false;
    for (const cat of ASSET_CATEGORY_KEYS) {
      if (draft.categories[cat]) {
        draft.categories[cat] = {
          ...draft.categories[cat],
          status: 'unavailable',
          note: 'Asset array missing from avatar response.',
        };
      }
    }
  }

  // 5. Process currently-wearing asset IDs
  if (Array.isArray(currentlyWearing)) {
    for (const wornId of currentlyWearing) {
      const sId = String(wornId);
      const existsInAssets = draft.assets.some((a) => a.assetId === sId);
      const existsInProps = Object.values(draft.properties).some(
        (p) => (p.value?.kind === 'asset' || p.value?.kind === 'animation') && p.value.assetId === sId
      );

      if (!existsInAssets && !existsInProps) {
        draft.assets.push({
          assetId: sId,
          name: null,
          assetTypeId: null,
          assetTypeName: null,
          category: 'unknown',
          classification: 'ignored',
          classificationSource: 'default',
          provenance: 'roblox_api',
          source: 'currently_wearing',
          note: null,
        });
        draft.source.warnings.push(`Currently-wearing asset ${sId} has no detailed type metadata.`);
      }
    }
  }

  return draft;
}

/**
 * Sanitizes an AvatarDraft before persisting or verifying
 */
export function sanitizeDraft(draft, options = {}) {
  if (!draft || typeof draft !== 'object') {
    throw new Error('Invalid draft: draft must be an object');
  }

  if (options.userId && draft.userId && String(draft.userId) !== String(options.userId)) {
    const err = new Error(`Draft userId ${draft.userId} does not match ${options.userId}`);
    err.code = 'forbidden';
    throw err;
  }

  const locked = new Set(draft.lockedAccessoryIds || []);
  const changeable = new Set(draft.changeableAccessoryIds || []);
  const ignored = new Set(draft.ignoredAccessoryIds || []);

  // Check for duplicate classification across lists
  for (const id of locked) {
    if (changeable.has(id) || ignored.has(id)) {
      const err = new Error(`Asset ${id} is classified in multiple lists.`);
      err.code = 'invalid_classification';
      throw err;
    }
  }
  for (const id of changeable) {
    if (ignored.has(id)) {
      const err = new Error(`Asset ${id} is classified in multiple lists.`);
      err.code = 'invalid_classification';
      throw err;
    }
  }

  // Drop unknown asset IDs that don't exist in assets
  const knownAssetIds = new Set((draft.assets || []).map((a) => a.assetId));

  const cleanLocked = [...locked].filter((id) => knownAssetIds.has(id));
  const cleanChangeable = [...changeable].filter((id) => knownAssetIds.has(id));
  const cleanIgnored = [...ignored].filter((id) => knownAssetIds.has(id));

  return {
    ...draft,
    lockedAccessoryIds: cleanLocked,
    changeableAccessoryIds: cleanChangeable,
    ignoredAccessoryIds: cleanIgnored,
  };
}

/**
 * Validates whether an avatar draft is well-formed
 */
export function verifyAvatarDraft(expected, current) {
  return verifyDraftComparison(expected, current);
}

import { verifyDraftComparison } from './verify.js';
