// ============================================================
// Night Town API - Crypto Service
// Scrypt password hashing, timing-safe equality, legacy sha256 fallback
// ============================================================

const crypto = require('node:crypto');

const SCRYPT_KEYLEN = 32;
const SCRYPT_OPTIONS = { N: 16384, r: 8, p: 1, maxmem: 32 * 1024 * 1024 };

/**
 * Generate a random salt hex string
 */
function generateSalt(length = 16) {
  return crypto.randomBytes(length).toString('hex');
}

/**
 * Hash password using scrypt
 */
function hashScrypt(password, salt) {
  return crypto.scryptSync(String(password), String(salt), SCRYPT_KEYLEN, SCRYPT_OPTIONS);
}

/**
 * Legacy sha256 hash helper for backwards compatibility
 */
function hashSha256(password, salt) {
  return crypto.createHash('sha256').update(String(salt) + String(password)).digest();
}

/**
 * Safely converts string, Buffer, or MongoDB BSON Binary to Buffer
 */
function toBuffer(val) {
  if (!val) return null;
  if (Buffer.isBuffer(val)) return val;
  if (val.buffer && Buffer.isBuffer(val.buffer)) return val.buffer;
  if (val.buffer && ArrayBuffer.isView(val)) return Buffer.from(val.buffer);
  if (typeof val === 'string') return Buffer.from(val, 'hex');
  return Buffer.from(val);
}

/**
 * Verify a password against a stored password record.
 * Supports:
 * - Scrypt format: { salt, digest, algo: 'scrypt' }
 * - Legacy format: { salt, digest } (sha256)
 */
function verifyPassword(password, passRecord) {
  if (!passRecord || !passRecord.digest || !passRecord.salt) return false;

  const expected = toBuffer(passRecord.digest);
  if (!expected) return false;

  const isScrypt = passRecord.algo === 'scrypt' || passRecord.algo === undefined && expected.length === SCRYPT_KEYLEN && passRecord.salt.length === 32;

  // Try scrypt first if marked or probable
  if (passRecord.algo === 'scrypt') {
    try {
      const actual = hashScrypt(password, passRecord.salt);
      if (actual.length === expected.length && crypto.timingSafeEqual(actual, expected)) {
        return true;
      }
    } catch {
      // Fall through
    }
  }

  // Also check legacy sha256 fallback
  try {
    const sha = hashSha256(password, passRecord.salt);
    if (sha.length === expected.length && crypto.timingSafeEqual(sha, expected)) {
      return true;
    }
  } catch {
    // Ignore error
  }

  // If algo was not explicitly set to sha256, try scrypt as well
  if (!passRecord.algo) {
    try {
      const actual = hashScrypt(password, passRecord.salt);
      if (actual.length === expected.length && crypto.timingSafeEqual(actual, expected)) {
        return true;
      }
    } catch {
      // Ignore
    }
  }

  return false;
}

/**
 * Hash a password into a new storage record with scrypt
 */
function createPasswordRecord(password) {
  const salt = generateSalt(16);
  const digest = hashScrypt(password, salt);
  return {
    salt,
    digest,
    algo: 'scrypt',
  };
}

module.exports = {
  generateSalt,
  hashScrypt,
  verifyPassword,
  createPasswordRecord,
  toBuffer,
};
