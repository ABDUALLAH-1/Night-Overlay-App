/**
 * Avatar Identity Lock — canonical contract shared by the Electron main process
 * and the React renderer.
 *
 * This file is intentionally dependency-free and browser/Node agnostic. The
 * main process imports it with a relative path, the renderer imports it through
 * the `@/shared/avatar` alias, and both sides therefore validate against the
 * exact same field names, asset type mappings and default policies.
 */

// ─────────────────────────────────────────────────────────────────────────────
// Lock / provenance primitives
// ─────────────────────────────────────────────────────────────────────────────

export type LockState = 'locked' | 'changeable' | 'ignored';
export type AvatarFieldStatus = 'available' | 'manual' | 'unavailable';
export type AvatarProvenance = 'roblox_api' | 'manual' | 'default' | 'unknown';
export type EnforcementPolicy = 'warn' | 'block' | 'review';
export type AvatarCreationMethod = 'imported' | 'manual';
export type AvatarApiSource = 'roblox_v4' | 'roblox_v2' | 'roblox_v1' | 'manual' | 'unknown';
export type AvatarAuthMode = 'oauth' | 'public' | 'none';
export type AssetClassificationSource = 'explicit' | 'category' | 'default';
export type AvatarAssetSource = 'v4' | 'v2' | 'v1' | 'currently_wearing' | 'manual';

export const LOCK_STATES: LockState[] = ['locked', 'changeable', 'ignored'];
export const ENFORCEMENT_POLICIES: EnforcementPolicy[] = ['warn', 'block', 'review'];
export const CREATION_METHODS: AvatarCreationMethod[] = ['imported', 'manual'];

export function isLockState(value: unknown): value is LockState {
  return value === 'locked' || value === 'changeable' || value === 'ignored';
}

export function isEnforcementPolicy(value: unknown): value is EnforcementPolicy {
  return value === 'warn' || value === 'block' || value === 'review';
}

export function isAvatarFieldStatus(value: unknown): value is AvatarFieldStatus {
  return value === 'available' || value === 'manual' || value === 'unavailable';
}

export function isAvatarProvenance(value: unknown): value is AvatarProvenance {
  return value === 'roblox_api' || value === 'manual' || value === 'default' || value === 'unknown';
}

export function isCreationMethod(value: unknown): value is AvatarCreationMethod {
  return value === 'imported' || value === 'manual';
}

export function isAvatarApiSource(value: unknown): value is AvatarApiSource {
  return (
    value === 'roblox_v4' ||
    value === 'roblox_v2' ||
    value === 'roblox_v1' ||
    value === 'manual' ||
    value === 'unknown'
  );
}

export function isAvatarAuthMode(value: unknown): value is AvatarAuthMode {
  return value === 'oauth' || value === 'public' || value === 'none';
}

export function isAvatarAssetSource(value: unknown): value is AvatarAssetSource {
  return (
    value === 'v4' ||
    value === 'v2' ||
    value === 'v1' ||
    value === 'currently_wearing' ||
    value === 'manual'
  );
}

export function isAssetClassificationSource(value: unknown): value is AssetClassificationSource {
  return value === 'explicit' || value === 'category' || value === 'default';
}

// ─────────────────────────────────────────────────────────────────────────────
// Identity fields
// ─────────────────────────────────────────────────────────────────────────────

export const IDENTITY_FIELD_KEYS = [
  'Head',
  'Face',
  'HairAccessory',
  'BeardAccessory',
  'ScarAccessory',
  'HeadColor',
  'TorsoColor',
  'LeftArmColor',
  'RightArmColor',
  'LeftLegColor',
  'RightLegColor',
  'LeftArm',
  'RightArm',
  'Torso',
  'LeftLeg',
  'RightLeg',
  'BodyTypeScale',
  'ProportionScale',
  'HeightScale',
  'WidthScale',
  'DepthScale',
  'HeadScale',
  'IdleAnimation',
  'WalkAnimation',
  'RunAnimation',
  'JumpAnimation',
  'FallAnimation',
  'ClimbAnimation',
  'SwimAnimation',
  'MoodAnimation',
  'StaticFacialAnimation',
  'PlayerAvatarType',
] as const;

export type IdentityFieldKey = (typeof IDENTITY_FIELD_KEYS)[number];

export type IdentityFieldGroup =
  | 'head_face'
  | 'hair'
  | 'beard'
  | 'scar'
  | 'body_parts'
  | 'proportions'
  | 'body_colors'
  | 'animations'
  | 'avatar_type';

export type IdentityFieldValueKind =
  | 'asset'
  | 'asset_list'
  | 'color'
  | 'scale'
  | 'animation'
  | 'avatar_type';

export interface IdentityFieldDefinition {
  label: string;
  shortLabel: string;
  group: IdentityFieldGroup;
  kind: IdentityFieldValueKind;
  description: string;
}

export const IDENTITY_GROUP_DEFINITIONS: Record<
  IdentityFieldGroup,
  { label: string; description: string }
> = {
  head_face: {
    label: 'Head & Face',
    description: 'The head mesh and face asset. Roblox exposes these as asset IDs.',
  },
  hair: {
    label: 'Hair',
    description: 'The primary HairAccessory asset. Hair is part of the locked identity.',
  },
  beard: {
    label: 'Beard',
    description:
      'Internal NightOS field. Roblox has no dedicated beard property, so classify the actual beard asset ID here.',
  },
  scar: {
    label: 'Scars & Facial Marks',
    description:
      'Internal NightOS field. Scars may be stored as face accessories or layered assets; identify them by asset ID.',
  },
  body_parts: {
    label: 'Body Parts',
    description: 'Classic body-part asset IDs (head, torso, arms and legs).',
  },
  proportions: {
    label: 'Body Proportions',
    description:
      'Body Type and Proportion are 0-1 values. Height, Width, Depth and Head are multipliers that default to 1 and may exceed 1.',
  },
  body_colors: {
    label: 'Body Colors',
    description: 'Six body colors, normalized to #RRGGBB when Roblox returns a verified hex value.',
  },
  animations: {
    label: 'Animations',
    description:
      'Animation asset IDs. Default animations are not always listed by the avatar API, so missing values stay unknown.',
  },
  avatar_type: {
    label: 'Avatar Type',
    description:
      'Raw Roblox playerAvatarType value (1 or 3). The R6/R15 meaning is intentionally not assumed.',
  },
};

export const IDENTITY_FIELD_DEFINITIONS = {
  Head: {
    label: 'Head',
    shortLabel: 'Head',
    group: 'head_face',
    kind: 'asset',
    description: 'Head mesh asset ID.',
  },
  Face: {
    label: 'Face',
    shortLabel: 'Face',
    group: 'head_face',
    kind: 'asset',
    description: 'Face asset ID.',
  },
  HairAccessory: {
    label: 'Hair Accessory',
    shortLabel: 'Hair',
    group: 'hair',
    kind: 'asset',
    description: 'Primary HairAccessory asset ID.',
  },
  BeardAccessory: {
    label: 'Beard (internal)',
    shortLabel: 'Beard',
    group: 'beard',
    kind: 'asset_list',
    description: 'Internal beard asset IDs. Never inferred from a generic accessory category.',
  },
  ScarAccessory: {
    label: 'Scar / Facial Mark (internal)',
    shortLabel: 'Scar',
    group: 'scar',
    kind: 'asset_list',
    description: 'Internal scar or facial-mark asset IDs.',
  },
  HeadColor: {
    label: 'Head Color',
    shortLabel: 'Head',
    group: 'body_colors',
    kind: 'color',
    description: 'Head body color.',
  },
  TorsoColor: {
    label: 'Torso Color',
    shortLabel: 'Torso',
    group: 'body_colors',
    kind: 'color',
    description: 'Torso body color.',
  },
  LeftArmColor: {
    label: 'Left Arm Color',
    shortLabel: 'L. Arm',
    group: 'body_colors',
    kind: 'color',
    description: 'Left arm body color.',
  },
  RightArmColor: {
    label: 'Right Arm Color',
    shortLabel: 'R. Arm',
    group: 'body_colors',
    kind: 'color',
    description: 'Right arm body color.',
  },
  LeftLegColor: {
    label: 'Left Leg Color',
    shortLabel: 'L. Leg',
    group: 'body_colors',
    kind: 'color',
    description: 'Left leg body color.',
  },
  RightLegColor: {
    label: 'Right Leg Color',
    shortLabel: 'R. Leg',
    group: 'body_colors',
    kind: 'color',
    description: 'Right leg body color.',
  },
  LeftArm: {
    label: 'Left Arm',
    shortLabel: 'Left Arm',
    group: 'body_parts',
    kind: 'asset',
    description: 'Left arm body-part asset ID.',
  },
  RightArm: {
    label: 'Right Arm',
    shortLabel: 'Right Arm',
    group: 'body_parts',
    kind: 'asset',
    description: 'Right arm body-part asset ID.',
  },
  Torso: {
    label: 'Torso',
    shortLabel: 'Torso',
    group: 'body_parts',
    kind: 'asset',
    description: 'Torso body-part asset ID.',
  },
  LeftLeg: {
    label: 'Left Leg',
    shortLabel: 'Left Leg',
    group: 'body_parts',
    kind: 'asset',
    description: 'Left leg body-part asset ID.',
  },
  RightLeg: {
    label: 'Right Leg',
    shortLabel: 'Right Leg',
    group: 'body_parts',
    kind: 'asset',
    description: 'Right leg body-part asset ID.',
  },
  BodyTypeScale: {
    label: 'Body Type Scale',
    shortLabel: 'Body Type',
    group: 'proportions',
    kind: 'scale',
    description: 'Roblox bodyType scale (0-1; Roblox clamps values outside this range).',
  },
  ProportionScale: {
    label: 'Proportion Scale',
    shortLabel: 'Proportion',
    group: 'proportions',
    kind: 'scale',
    description: 'Roblox proportion scale (0-1; Roblox clamps values outside this range).',
  },
  HeightScale: {
    label: 'Height Scale',
    shortLabel: 'Height',
    group: 'proportions',
    kind: 'scale',
    description: 'Roblox height multiplier (default 1; may exceed 1).',
  },
  WidthScale: {
    label: 'Width Scale',
    shortLabel: 'Width',
    group: 'proportions',
    kind: 'scale',
    description: 'Roblox width multiplier (default 1; may exceed 1).',
  },
  DepthScale: {
    label: 'Depth Scale',
    shortLabel: 'Depth',
    group: 'proportions',
    kind: 'scale',
    description: 'Roblox depth multiplier (default 1; may exceed 1).',
  },
  HeadScale: {
    label: 'Head Scale',
    shortLabel: 'Head',
    group: 'proportions',
    kind: 'scale',
    description: 'Roblox head multiplier (default 1; may exceed 1).',
  },
  IdleAnimation: {
    label: 'Idle Animation',
    shortLabel: 'Idle',
    group: 'animations',
    kind: 'animation',
    description: 'Idle animation asset ID.',
  },
  WalkAnimation: {
    label: 'Walk Animation',
    shortLabel: 'Walk',
    group: 'animations',
    kind: 'animation',
    description: 'Walk animation asset ID.',
  },
  RunAnimation: {
    label: 'Run Animation',
    shortLabel: 'Run',
    group: 'animations',
    kind: 'animation',
    description: 'Run animation asset ID.',
  },
  JumpAnimation: {
    label: 'Jump Animation',
    shortLabel: 'Jump',
    group: 'animations',
    kind: 'animation',
    description: 'Jump animation asset ID.',
  },
  FallAnimation: {
    label: 'Fall Animation',
    shortLabel: 'Fall',
    group: 'animations',
    kind: 'animation',
    description: 'Fall animation asset ID.',
  },
  ClimbAnimation: {
    label: 'Climb Animation',
    shortLabel: 'Climb',
    group: 'animations',
    kind: 'animation',
    description: 'Climb animation asset ID.',
  },
  SwimAnimation: {
    label: 'Swim Animation',
    shortLabel: 'Swim',
    group: 'animations',
    kind: 'animation',
    description: 'Swim animation asset ID.',
  },
  MoodAnimation: {
    label: 'Mood Animation',
    shortLabel: 'Mood',
    group: 'animations',
    kind: 'animation',
    description: 'Mood animation asset ID.',
  },
  StaticFacialAnimation: {
    label: 'Static Facial Animation',
    shortLabel: 'Static Face',
    group: 'animations',
    kind: 'animation',
    description:
      'Not exposed as a dedicated, verified property by the public avatar API. Configure the asset ID manually if needed.',
  },
  PlayerAvatarType: {
    label: 'Player Avatar Type',
    shortLabel: 'Avatar Type',
    group: 'avatar_type',
    kind: 'avatar_type',
    description: 'Raw Roblox playerAvatarType (1 or 3). No R6/R15 mapping is assumed.',
  },
} satisfies Record<IdentityFieldKey, IdentityFieldDefinition>;

export function isIdentityFieldKey(value: unknown): value is IdentityFieldKey {
  return typeof value === 'string' && (IDENTITY_FIELD_KEYS as readonly string[]).includes(value);
}

// ─────────────────────────────────────────────────────────────────────────────
// Field values
// ─────────────────────────────────────────────────────────────────────────────

export interface AssetFieldValue {
  kind: 'asset';
  assetId: string | null;
  name: string | null;
  assetTypeId: number | null;
  assetTypeName: string | null;
}

export interface AssetListFieldValue {
  kind: 'asset_list';
  assetIds: string[];
  names: Record<string, string>;
}

export interface ColorFieldValue {
  kind: 'color';
  hex: string | null;
  raw: string | null;
}

export interface ScaleFieldValue {
  kind: 'scale';
  value: number | null;
}

export interface AnimationFieldValue {
  kind: 'animation';
  assetId: string | null;
  name: string | null;
}

export interface AvatarTypeFieldValue {
  kind: 'avatar_type';
  value: number | null;
  label: string | null;
}

export type AvatarFieldValue =
  | AssetFieldValue
  | AssetListFieldValue
  | ColorFieldValue
  | ScaleFieldValue
  | AnimationFieldValue
  | AvatarTypeFieldValue;

export interface AvatarIdentityField {
  key: IdentityFieldKey;
  label: string;
  group: IdentityFieldGroup;
  value: AvatarFieldValue;
  state: LockState;
  status: AvatarFieldStatus;
  provenance: AvatarProvenance;
  note: string | null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Accessories / clothing categories
// ─────────────────────────────────────────────────────────────────────────────

export const ASSET_CATEGORY_KEYS = [
  'HatAccessory',
  'FaceAccessory',
  'NeckAccessory',
  'ShouldersAccessory',
  'FrontAccessory',
  'BackAccessory',
  'WaistAccessory',
  'Shirt',
  'Pants',
  'GraphicTShirt',
] as const;

export type AssetCategoryKey = (typeof ASSET_CATEGORY_KEYS)[number];
export type AssetCategoryOrUnknown = AssetCategoryKey | 'unknown';

export const ASSET_CATEGORY_DEFINITIONS: Record<
  AssetCategoryKey,
  { label: string; description: string; defaultState: LockState }
> = {
  HatAccessory: {
    label: 'Hats',
    description: 'Classic hats and hat accessories.',
    defaultState: 'changeable',
  },
  FaceAccessory: {
    label: 'Glasses & Face Accessories',
    description: 'Face accessories. A beard or scar may be stored here — classify it explicitly.',
    defaultState: 'changeable',
  },
  NeckAccessory: {
    label: 'Neck Accessories',
    description: 'Neck accessories.',
    defaultState: 'changeable',
  },
  ShouldersAccessory: {
    label: 'Shoulder Accessories',
    description: 'Shoulder accessories.',
    defaultState: 'changeable',
  },
  FrontAccessory: {
    label: 'Front Accessories',
    description: 'Front accessories.',
    defaultState: 'changeable',
  },
  BackAccessory: {
    label: 'Back Accessories',
    description: 'Back accessories.',
    defaultState: 'changeable',
  },
  WaistAccessory: {
    label: 'Waist Accessories',
    description: 'Waist accessories.',
    defaultState: 'changeable',
  },
  Shirt: {
    label: 'Shirts',
    description: 'Classic and layered shirt assets.',
    defaultState: 'changeable',
  },
  Pants: {
    label: 'Pants',
    description: 'Classic and layered pants assets.',
    defaultState: 'changeable',
  },
  GraphicTShirt: {
    label: 'Graphic T-Shirts',
    description: 'Classic graphic T-shirt assets.',
    defaultState: 'changeable',
  },
};

export function isAssetCategoryKey(value: unknown): value is AssetCategoryKey {
  return typeof value === 'string' && (ASSET_CATEGORY_KEYS as readonly string[]).includes(value);
}

export interface AvatarAssetCategorySetting {
  key: AssetCategoryKey;
  label: string;
  state: LockState;
  status: AvatarFieldStatus;
  provenance: AvatarProvenance;
  note: string | null;
}

export interface AvatarAsset {
  assetId: string;
  name: string | null;
  assetTypeId: number | null;
  assetTypeName: string | null;
  category: AssetCategoryOrUnknown;
  classification: LockState;
  classificationSource: AssetClassificationSource;
  provenance: AvatarProvenance;
  source: AvatarAssetSource;
  note: string | null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Roblox asset type facts (verified asset-type IDs)
// ─────────────────────────────────────────────────────────────────────────────

export const ROBLOX_ASSET_TYPE_NAMES: Record<number, string> = {
  2: 'TShirt',
  8: 'Hat',
  11: 'Shirt',
  12: 'Pants',
  17: 'Head',
  18: 'Face',
  27: 'Torso',
  28: 'RightArm',
  29: 'LeftArm',
  30: 'LeftLeg',
  31: 'RightLeg',
  41: 'HairAccessory',
  42: 'FaceAccessory',
  43: 'NeckAccessory',
  44: 'ShoulderAccessory',
  45: 'FrontAccessory',
  46: 'BackAccessory',
  47: 'WaistAccessory',
  48: 'ClimbAnimation',
  50: 'FallAnimation',
  51: 'IdleAnimation',
  52: 'JumpAnimation',
  53: 'RunAnimation',
  54: 'SwimAnimation',
  55: 'WalkAnimation',
  64: 'TShirtAccessory',
  65: 'ShirtAccessory',
  66: 'PantsAccessory',
  67: 'JacketAccessory',
  68: 'SweaterAccessory',
  69: 'ShortsAccessory',
  70: 'LeftShoeAccessory',
  71: 'RightShoeAccessory',
  72: 'DressSkirtAccessory',
  78: 'MoodAnimation',
};

export const BODY_PART_ASSET_TYPE_TO_FIELD: Record<number, IdentityFieldKey> = {
  17: 'Head',
  18: 'Face',
  27: 'Torso',
  28: 'RightArm',
  29: 'LeftArm',
  30: 'LeftLeg',
  31: 'RightLeg',
};

/**
 * Reverse mapping used when a user manually enters a body-part or hair asset
 * ID. The value is metadata only; the asset ID remains the source of truth.
 */
export const ASSET_TYPE_ID_BY_IDENTITY_FIELD: Partial<Record<IdentityFieldKey, number>> = {
  Head: 17,
  Face: 18,
  Torso: 27,
  RightArm: 28,
  LeftArm: 29,
  LeftLeg: 30,
  RightLeg: 31,
  HairAccessory: 41,
};

export const ANIMATION_ASSET_TYPE_TO_FIELD: Record<number, IdentityFieldKey> = {
  48: 'ClimbAnimation',
  50: 'FallAnimation',
  51: 'IdleAnimation',
  52: 'JumpAnimation',
  53: 'RunAnimation',
  54: 'SwimAnimation',
  55: 'WalkAnimation',
  78: 'MoodAnimation',
};

export const HAIR_ASSET_TYPE_ID = 41;

/**
 * Initial category suggestions only. These are asset types, not semantic
 * purposes: a beard can legitimately arrive as a FaceAccessory, and a scar can
 * arrive as a layered asset. Explicit per-asset classification always wins.
 */
export const ACCESSORY_ASSET_TYPE_TO_CATEGORY: Record<number, AssetCategoryKey> = {
  8: 'HatAccessory',
  42: 'FaceAccessory',
  43: 'NeckAccessory',
  44: 'ShouldersAccessory',
  45: 'FrontAccessory',
  46: 'BackAccessory',
  47: 'WaistAccessory',
  2: 'GraphicTShirt',
  11: 'Shirt',
  12: 'Pants',
  64: 'Shirt',
  65: 'Shirt',
  66: 'Pants',
  67: 'Shirt',
  68: 'Shirt',
  69: 'Pants',
};

export const SCALE_FIELD_BY_ROBLOX_KEY: Record<string, IdentityFieldKey> = {
  height: 'HeightScale',
  width: 'WidthScale',
  head: 'HeadScale',
  depth: 'DepthScale',
  proportion: 'ProportionScale',
  bodyType: 'BodyTypeScale',
};

export const BODY_COLOR_FIELD_BY_ROBLOX_KEY: Record<string, IdentityFieldKey> = {
  headColor: 'HeadColor',
  torsoColor: 'TorsoColor',
  leftArmColor: 'LeftArmColor',
  rightArmColor: 'RightArmColor',
  leftLegColor: 'LeftLegColor',
  rightLegColor: 'RightLegColor',
};

// ─────────────────────────────────────────────────────────────────────────────
// Draft / profile / verification contracts
// ─────────────────────────────────────────────────────────────────────────────

export interface AvatarDraftCompleteness {
  assets: boolean;
  bodyColors: boolean;
  scales: boolean;
  avatarType: boolean;
}

export interface AvatarDraftSource {
  api: AvatarApiSource;
  authMode: AvatarAuthMode;
  fetchedAt: string | null;
  warnings: string[];
  assetCount: number;
  completeness: AvatarDraftCompleteness;
}

export interface AvatarDraft {
  userId: string;
  creationMethod: AvatarCreationMethod;
  source: AvatarDraftSource;
  properties: Record<IdentityFieldKey, AvatarIdentityField>;
  categories: Record<AssetCategoryKey, AvatarAssetCategorySetting>;
  assets: AvatarAsset[];
  lockedAccessoryIds: string[];
  changeableAccessoryIds: string[];
  ignoredAccessoryIds: string[];
  enforcementPolicy: EnforcementPolicy;
}

export interface AvatarProfile {
  citizenId: string;
  userId: string;
  profileVersion: number;
  characterName: string | null;
  avatar: AvatarDraft & {
    baselineCreatedAt: string;
    revision: number;
  };
  createdAt: string;
  updatedAt: string;
}

export interface AvatarProfileSummary {
  exists: boolean;
  citizenId: string;
  userId: string;
  profileVersion: number;
  creationMethod: AvatarCreationMethod | null;
  baselineCreatedAt: string | null;
  updatedAt: string | null;
  enforcementPolicy: EnforcementPolicy | null;
  revision: number;
  lockedCount: number;
  changeableCount: number;
  ignoredCount: number;
  unavailableCount: number;
}

export interface AvatarVerificationDifference {
  key: string;
  label: string;
  group: string;
  expected: string;
  current: string;
}

export interface AvatarUnableField {
  key: string;
  label: string;
  group: string;
  reason: string;
}

export interface AvatarVerificationResult {
  status: 'match' | 'mismatch' | 'partial' | 'unavailable';
  citizenId: string;
  userId: string;
  checkedAt: string;
  profileVersion: number;
  policy: EnforcementPolicy;
  differences: AvatarVerificationDifference[];
  unableToVerify: AvatarUnableField[];
  matchedKeys: string[];
  summary: {
    checked: number;
    matched: number;
    mismatched: number;
    unable: number;
  };
  fetch: {
    ok: boolean;
    source: AvatarApiSource;
    authMode: AvatarAuthMode;
    warnings: string[];
  };
  enforcement: {
    policy: EnforcementPolicy;
    canContinue: boolean;
    requiresReview: boolean;
    message: string;
  };
}

export interface AvatarUser {
  id: string;
  name: string;
  displayName: string;
  picture: string | null;
}

export interface AvatarOAuthStatus {
  configured: boolean;
  connected: boolean;
  storage: 'encrypted' | 'memory' | 'none';
  user: AvatarUser | null;
  expiresAt: string | null;
  scopes: string[];
  redirectUri: string | null;
  error: string | null;
}

export type AvatarApiErrorCode =
  | 'oauth_not_configured'
  | 'oauth_failed'
  | 'unauthorized'
  | 'forbidden'
  | 'not_found'
  | 'rate_limited'
  | 'network_error'
  | 'invalid_response'
  | 'invalid_request'
  | 'invalid_classification'
  | 'baseline_exists'
  | 'no_baseline'
  | 'conflict'
  | 'database_unavailable'
  | 'avatar_unavailable'
  | 'server_error';

export interface AvatarApiErrorBody {
  success: false;
  error: AvatarApiErrorCode;
  message: string;
  retryAfterSeconds?: number;
}

// ─────────────────────────────────────────────────────────────────────────────
// Pure helpers (used by both processes)
// ─────────────────────────────────────────────────────────────────────────────

export function emptyFieldValue(kind: IdentityFieldValueKind): AvatarFieldValue {
  switch (kind) {
    case 'asset':
      return { kind: 'asset', assetId: null, name: null, assetTypeId: null, assetTypeName: null };
    case 'asset_list':
      return { kind: 'asset_list', assetIds: [], names: {} };
    case 'color':
      return { kind: 'color', hex: null, raw: null };
    case 'scale':
      return { kind: 'scale', value: null };
    case 'animation':
      return { kind: 'animation', assetId: null, name: null };
    case 'avatar_type':
      return { kind: 'avatar_type', value: null, label: null };
  }
}

export function createEmptyAvatarDraft(
  userId = '',
  creationMethod: AvatarCreationMethod = 'manual'
): AvatarDraft {
  const properties = {} as Record<IdentityFieldKey, AvatarIdentityField>;

  for (const key of IDENTITY_FIELD_KEYS) {
    const definition = IDENTITY_FIELD_DEFINITIONS[key];
    // Beard, scar and static facial animation have no verified dedicated Roblox
    // property. Defaulting them to "ignored" avoids a false identity warning;
    // the user can explicitly lock and set them at any time.
    const state: LockState =
      key === 'BeardAccessory' || key === 'ScarAccessory' || key === 'StaticFacialAnimation'
        ? 'ignored'
        : 'locked';

    properties[key] = {
      key,
      label: definition.label,
      group: definition.group,
      value: emptyFieldValue(definition.kind),
      state,
      status: 'unavailable',
      provenance: 'unknown',
      note: null,
    };
  }

  const categories = {} as Record<AssetCategoryKey, AvatarAssetCategorySetting>;
  for (const key of ASSET_CATEGORY_KEYS) {
    const definition = ASSET_CATEGORY_DEFINITIONS[key];
    categories[key] = {
      key,
      label: definition.label,
      state: definition.defaultState,
      status: 'available',
      provenance: 'default',
      note: null,
    };
  }

  return {
    userId,
    creationMethod,
    source: {
      api: creationMethod === 'manual' ? 'manual' : 'unknown',
      authMode: 'none',
      fetchedAt: null,
      warnings: [],
      assetCount: 0,
      completeness: {
        // A manual draft is authored by the user, so an empty category is an
        // intentional "none" assertion. An imported draft is only complete once
        // the avatar API actually returned an assets array.
        assets: creationMethod === 'manual',
        bodyColors: false,
        scales: false,
        avatarType: false,
      },
    },
    properties,
    categories,
    assets: [],
    lockedAccessoryIds: [],
    changeableAccessoryIds: [],
    ignoredAccessoryIds: [],
    enforcementPolicy: 'warn',
  };
}

export function normalizeAssetIdString(value: unknown): string {
  const raw = String(value ?? '').trim();
  return /^\d{1,25}$/.test(raw) ? raw : '';
}

export function normalizeColorHex(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const raw = value.trim();
  const match = /^#?([0-9a-fA-F]{6})(?:[0-9a-fA-F]{2})?$/.exec(raw);
  if (!match) return null;
  return `#${match[1].toUpperCase()}`;
}

/**
 * NightOS validation bounds for the six Roblox scale fields.
 *
 * The official v4 `ScaleModel` schema types every scale as a plain number and
 * does not publish per-field bounds. `BodyTypeScale` and `ProportionScale` are
 * documented to clamp to 0-1. `HeightScale`, `WidthScale`, `DepthScale` and
 * `HeadScale` are multipliers that default to 1 and legitimately exceed 1
 * (for example a 1.3 height multiplier). The 0-10 bound on those multipliers
 * is a NightOS sanity guard, not an official Roblox limit.
 */
export const SCALE_FIELD_LIMITS: Record<IdentityFieldKey, { min: number; max: number } | null> = {
  Head: null,
  Face: null,
  HairAccessory: null,
  BeardAccessory: null,
  ScarAccessory: null,
  HeadColor: null,
  TorsoColor: null,
  LeftArmColor: null,
  RightArmColor: null,
  LeftLegColor: null,
  RightLegColor: null,
  LeftArm: null,
  RightArm: null,
  Torso: null,
  LeftLeg: null,
  RightLeg: null,
  BodyTypeScale: { min: 0, max: 1 },
  ProportionScale: { min: 0, max: 1 },
  HeightScale: { min: 0, max: 10 },
  WidthScale: { min: 0, max: 10 },
  DepthScale: { min: 0, max: 10 },
  HeadScale: { min: 0, max: 10 },
  IdleAnimation: null,
  WalkAnimation: null,
  RunAnimation: null,
  JumpAnimation: null,
  FallAnimation: null,
  ClimbAnimation: null,
  SwimAnimation: null,
  MoodAnimation: null,
  StaticFacialAnimation: null,
  PlayerAvatarType: null,
};

export function scaleLimitsForField(
  fieldKey: IdentityFieldKey
): { min: number; max: number } | null {
  return SCALE_FIELD_LIMITS[fieldKey] ?? null;
}

/**
 * Rounds a scale to four decimals and rejects values outside the field's
 * verified bounds. A rejected value must be surfaced as unavailable/unknown,
 * never clamped or replaced with a guess.
 */
export function normalizeScale(value: unknown, fieldKey: IdentityFieldKey): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const limits = scaleLimitsForField(fieldKey);
  if (!limits) return null;
  if (value < limits.min || value > limits.max) return null;
  return Math.round(value * 10000) / 10000;
}

export function normalizeAvatarType(value: unknown): number | null {
  const numeric = typeof value === 'number' ? value : Number(value);
  return numeric === 1 || numeric === 3 ? numeric : null;
}

export function uniqueAssetIds(values: unknown): string[] {
  if (!Array.isArray(values)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const value of values) {
    const id = normalizeAssetIdString(value);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

export function setEquals(a: Iterable<string>, b: Iterable<string>): boolean {
  const left = new Set(a);
  const right = new Set(b);
  if (left.size !== right.size) return false;
  for (const value of left) {
    if (!right.has(value)) return false;
  }
  return true;
}

export function formatAssetId(assetId: string | null): string {
  return assetId ? `Asset ${assetId}` : 'None / unavailable';
}

export function formatFieldValue(field: AvatarIdentityField): string {
  const value = field.value;

  if (field.status === 'unavailable') {
    return field.note ? `Unable to verify — ${field.note}` : 'Unable to verify';
  }

  switch (value.kind) {
    case 'asset':
      return value.assetId
        ? `${value.name ? `${value.name} · ` : ''}Asset ${value.assetId}`
        : 'None';
    case 'asset_list':
      return value.assetIds.length
        ? value.assetIds
            .map((id) => (value.names[id] ? `${value.names[id]} (${id})` : `Asset ${id}`))
            .join(', ')
        : 'None';
    case 'color':
      return value.hex || value.raw || 'Unknown';
    case 'scale':
      return value.value === null ? 'Unknown' : value.value.toFixed(3);
    case 'animation':
      return value.assetId
        ? `${value.name ? `${value.name} · ` : ''}Asset ${value.assetId}`
        : 'None';
    case 'avatar_type':
      return value.value === null
        ? 'Unknown'
        : `Type ${value.value}${value.label ? ` (${value.label})` : ''}`;
  }
}

export function formatAssetClassification(state: LockState): string {
  if (state === 'locked') return 'Locked identity';
  if (state === 'changeable') return 'Changeable cosmetic';
  return 'Ignored';
}

export function countDraftStates(draft: AvatarDraft): {
  locked: number;
  changeable: number;
  ignored: number;
  unavailable: number;
} {
  let locked = 0;
  let changeable = 0;
  let ignored = 0;
  let unavailable = 0;

  for (const key of IDENTITY_FIELD_KEYS) {
    const field = draft.properties[key];
    if (field.state === 'locked') {
      locked += 1;
      if (field.status === 'unavailable') unavailable += 1;
    } else if (field.state === 'changeable') {
      changeable += 1;
    } else {
      ignored += 1;
    }
  }

  return { locked, changeable, ignored, unavailable };
}

export function applyAssetClassifications(draft: AvatarDraft): AvatarDraft {
  const locked = new Set(draft.lockedAccessoryIds);
  const changeable = new Set(draft.changeableAccessoryIds);
  const ignored = new Set(draft.ignoredAccessoryIds);

  const assets = draft.assets.map((asset): AvatarAsset => {
    if (locked.has(asset.assetId)) {
      return { ...asset, classification: 'locked', classificationSource: 'explicit' };
    }
    if (changeable.has(asset.assetId)) {
      return { ...asset, classification: 'changeable', classificationSource: 'explicit' };
    }
    if (ignored.has(asset.assetId)) {
      return { ...asset, classification: 'ignored', classificationSource: 'explicit' };
    }
    if (asset.category !== 'unknown') {
      return {
        ...asset,
        classification: draft.categories[asset.category].state,
        classificationSource: 'category',
      };
    }
    return { ...asset, classification: 'ignored', classificationSource: 'default' };
  });

  return { ...draft, assets };
}

export function setDraftAssetClassification(
  draft: AvatarDraft,
  assetId: string,
  state: LockState
): AvatarDraft {
  const id = normalizeAssetIdString(assetId);
  if (!id) return draft;

  const remove = (list: string[]) => list.filter((value) => value !== id);
  const next: AvatarDraft = {
    ...draft,
    lockedAccessoryIds: remove(draft.lockedAccessoryIds),
    changeableAccessoryIds: remove(draft.changeableAccessoryIds),
    ignoredAccessoryIds: remove(draft.ignoredAccessoryIds),
  };

  if (state === 'locked') next.lockedAccessoryIds.push(id);
  else if (state === 'changeable') next.changeableAccessoryIds.push(id);
  else next.ignoredAccessoryIds.push(id);

  return applyAssetClassifications(next);
}

export function setDraftCategoryState(
  draft: AvatarDraft,
  category: AssetCategoryKey,
  state: LockState
): AvatarDraft {
  const categoryAssetIds = new Set(
    draft.assets.filter((asset) => asset.category === category).map((asset) => asset.assetId)
  );

  const withoutCategoryOverrides = (list: string[]) =>
    list.filter((value) => !categoryAssetIds.has(value));

  const next: AvatarDraft = {
    ...draft,
    categories: {
      ...draft.categories,
      [category]: {
        ...draft.categories[category],
        state,
        provenance: 'manual',
        note: null,
      },
    },
    lockedAccessoryIds: withoutCategoryOverrides(draft.lockedAccessoryIds),
    changeableAccessoryIds: withoutCategoryOverrides(draft.changeableAccessoryIds),
    ignoredAccessoryIds: withoutCategoryOverrides(draft.ignoredAccessoryIds),
  };

  return applyAssetClassifications(next);
}

export function addDraftAsset(
  draft: AvatarDraft,
  input: {
    assetId: unknown;
    name?: unknown;
    category?: unknown;
    state?: unknown;
  }
): AvatarDraft {
  const assetId = normalizeAssetIdString(input.assetId);
  if (!assetId) return draft;

  const category: AssetCategoryOrUnknown = isAssetCategoryKey(input.category)
    ? input.category
    : 'unknown';
  const state: LockState = isLockState(input.state) ? input.state : 'ignored';
  const name = typeof input.name === 'string' ? input.name.trim().slice(0, 120) || null : null;

  const existing = draft.assets.find((asset) => asset.assetId === assetId);
  const asset: AvatarAsset = {
    assetId,
    name: name ?? existing?.name ?? null,
    assetTypeId: existing?.assetTypeId ?? null,
    assetTypeName: existing?.assetTypeName ?? null,
    category: category === 'unknown' ? existing?.category ?? 'unknown' : category,
    classification: state,
    classificationSource: 'explicit',
    provenance: 'manual',
    source: 'manual',
    note: existing?.note ?? null,
  };

  const assets = existing
    ? draft.assets.map((item) => (item.assetId === assetId ? asset : item))
    : [...draft.assets, asset];

  const next = setDraftAssetClassification({ ...draft, assets }, assetId, state);
  return next;
}

export function removeDraftAsset(draft: AvatarDraft, assetId: string): AvatarDraft {
  const id = normalizeAssetIdString(assetId);
  if (!id) return draft;

  const next: AvatarDraft = {
    ...draft,
    assets: draft.assets.filter((asset) => asset.assetId !== id),
    lockedAccessoryIds: draft.lockedAccessoryIds.filter((value) => value !== id),
    changeableAccessoryIds: draft.changeableAccessoryIds.filter((value) => value !== id),
    ignoredAccessoryIds: draft.ignoredAccessoryIds.filter((value) => value !== id),
  };

  return applyAssetClassifications(next);
}

export function updateDraftFieldState(
  draft: AvatarDraft,
  key: IdentityFieldKey,
  state: LockState
): AvatarDraft {
  return {
    ...draft,
    properties: {
      ...draft.properties,
      [key]: { ...draft.properties[key], state },
    },
  };
}

export function updateDraftFieldValue(
  draft: AvatarDraft,
  key: IdentityFieldKey,
  value: AvatarFieldValue,
  note: string | null = null
): AvatarDraft {
  const definition = IDENTITY_FIELD_DEFINITIONS[key];
  if (definition.kind !== value.kind) return draft;

  return {
    ...draft,
    properties: {
      ...draft.properties,
      [key]: {
        ...draft.properties[key],
        value,
        status: 'manual',
        provenance: 'manual',
        note,
      },
    },
  };
}

/**
 * Clearing a scalar field means "no approved value", so it must not silently
 * become a confirmed "None" during verification. An asset list is different:
 * an empty list is an explicit assertion that the character has no beard/scar.
 */
export function clearDraftFieldValue(draft: AvatarDraft, key: IdentityFieldKey): AvatarDraft {
  const definition = IDENTITY_FIELD_DEFINITIONS[key];

  if (definition.kind === 'asset_list') {
    return {
      ...draft,
      properties: {
        ...draft.properties,
        [key]: {
          ...draft.properties[key],
          value: { kind: 'asset_list', assetIds: [], names: {} },
          status: 'manual',
          provenance: 'manual',
          note: 'Manually confirmed as none.',
        },
      },
    };
  }

  return {
    ...draft,
    properties: {
      ...draft.properties,
      [key]: {
        ...draft.properties[key],
        value: emptyFieldValue(definition.kind),
        status: 'unavailable',
        provenance: 'manual',
        note: 'Cleared manually; no approved value is configured.',
      },
    },
  };
}

export function updateDraftPolicy(draft: AvatarDraft, policy: EnforcementPolicy): AvatarDraft {
  return { ...draft, enforcementPolicy: policy };
}
