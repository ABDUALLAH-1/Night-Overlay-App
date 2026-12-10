// ============================================================
// NightOS Avatar Identity Lock - Persistence Store
// MongoDB storage for baselines, policies, audits, and user draft sanitization
// ============================================================

import logger from '../../logger.js';
import { sanitizeDraft } from './normalize.js';

export class AvatarStoreError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'AvatarStoreError';
    this.code = code;
  }
}

/**
 * Lazy DB getter to support both ESM unit tests and CommonJS production runtime
 */
async function getDatabase() {
  try {
    const dbModule = await import('../../db.js');
    return dbModule.getDb ? dbModule.getDb() : (dbModule.default?.getDb ? dbModule.default.getDb() : null);
  } catch {
    return null;
  }
}

/**
 * Validates and sanitizes a draft for a specific user and citizen
 */
export function sanitizeDraftForUser(draft, authenticatedUserId, citizenId) {
  if (!citizenId || String(citizenId).trim() === '') {
    throw new AvatarStoreError('invalid_request', 'citizenId is required and cannot be empty.');
  }

  const validPolicies = ['warn', 'block', 'review'];
  if (!validPolicies.includes(draft?.enforcementPolicy)) {
    throw new AvatarStoreError(
      'invalid_request',
      `Invalid enforcement policy "${draft?.enforcementPolicy}". Must be warn, block, or review.`
    );
  }

  if (draft.userId && String(draft.userId) !== String(authenticatedUserId)) {
    throw new AvatarStoreError(
      'forbidden',
      `Draft specifies userId "${draft.userId}" but caller is authenticated as "${authenticatedUserId}".`
    );
  }

  try {
    const sanitized = sanitizeDraft(draft, { userId: authenticatedUserId });
    return {
      ...sanitized,
      userId: String(authenticatedUserId),
    };
  } catch (err) {
    if (err.code === 'invalid_classification') {
      throw new AvatarStoreError('invalid_classification', err.message);
    }
    if (err.code === 'forbidden') {
      throw new AvatarStoreError('forbidden', err.message);
    }
    throw new AvatarStoreError('invalid_request', err.message);
  }
}

/**
 * MongoDB Baseline & Audit Operations
 */
export async function getAvatarProfile(citizenId) {
  const db = await getDatabase();
  if (!db) return null;
  return db.collection('avatar_baselines').findOne({ citizenId: String(citizenId) });
}

export async function saveAvatarBaseline({ citizenId, userId, draft, characterName }) {
  const db = await getDatabase();
  if (!db) throw new Error('Database is offline');

  const now = new Date().toISOString();
  const sanitized = sanitizeDraftForUser(draft, userId, citizenId);

  const profile = {
    citizenId: String(citizenId),
    userId: String(userId),
    characterName: characterName || 'Citizen',
    profileVersion: 1,
    avatar: {
      ...sanitized,
      baselineCreatedAt: now,
      revision: 1,
    },
    updatedAt: now,
  };

  await db.collection('avatar_baselines').updateOne(
    { citizenId: String(citizenId) },
    { $set: profile, $setOnInsert: { createdAt: now } },
    { upsert: true }
  );

  return profile;
}

export async function deleteAvatarBaseline(citizenId) {
  const db = await getDatabase();
  if (!db) return false;
  const res = await db.collection('avatar_baselines').deleteOne({ citizenId: String(citizenId) });
  return res.deletedCount > 0;
}

export async function logAvatarAudit(record) {
  const db = await getDatabase();
  if (!db) return;
  try {
    await db.collection('avatar_audits').insertOne({
      ...record,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    logger?.warn?.('[AvatarStore] Failed to write audit log:', { error: err.message });
  }
}

export async function getAvatarAudits(citizenId, limit = 50) {
  const db = await getDatabase();
  if (!db) return [];
  return db
    .collection('avatar_audits')
    .find({ citizenId: String(citizenId) })
    .sort({ timestamp: -1 })
    .limit(limit)
    .toArray();
}
