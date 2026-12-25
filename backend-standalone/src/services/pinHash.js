// ============================================================
// Night Town API - Bank PIN hashing
// One format for the API and the M4 migration:
//   scrypt$<salt base64>$<hash base64>
// node crypto.scrypt, 16-byte random salt, 32-byte key, default cost.
// ============================================================

const crypto = require('node:crypto');
const { promisify } = require('node:util');

const scrypt = promisify(crypto.scrypt);
const PREFIX = 'scrypt';
const SALT_BYTES = 16;
const KEY_BYTES = 32;
const PIN_PATTERN = /^\d{4}$/;

function isValidPin(pin) {
  return typeof pin === 'string' && PIN_PATTERN.test(pin);
}

function isPinHash(value) {
  if (typeof value !== 'string') return false;
  const parts = value.split('$');
  return parts.length === 3 && parts[0] === PREFIX && parts[1].length > 0 && parts[2].length > 0;
}

/** Hashes a 4-digit PIN. Throws on anything else. */
async function hashPin(pin) {
  if (!isValidPin(pin)) throw new Error('hashPin: the PIN must be 4 digits');
  return hashSecret(pin);
}

/** The same format for any password; the caller checks its rules. */
async function hashSecret(secret) {
  const salt = crypto.randomBytes(SALT_BYTES);
  const key = await scrypt(secret, salt, KEY_BYTES);
  return `${PREFIX}$${salt.toString('base64')}$${key.toString('base64')}`;
}

/** True when `pin` matches the stored hash. Never throws on bad input. */
async function verifyPin(pin, stored) {
  if (typeof pin !== 'string' || !isPinHash(stored)) return false;
  const [, saltB64, hashB64] = stored.split('$');
  const expected = Buffer.from(hashB64, 'base64');
  if (expected.length !== KEY_BYTES) return false;
  const actual = await scrypt(pin, Buffer.from(saltB64, 'base64'), KEY_BYTES);
  return crypto.timingSafeEqual(actual, expected);
}

module.exports = { hashPin, hashSecret, verifyPin, verifySecret: verifyPin, isPinHash, isValidPin };
