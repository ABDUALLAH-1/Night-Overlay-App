// ============================================================
// Night Town API - ER:LC server command guard
// Which in-game commands the overlay may send through the server key, and
// who may send them. Anything not on the list is refused and audited.
// ============================================================

const logger = require('../logger');
const accounts = require('./accounts');

// Commands staff may send from the overlay. Kept small on purpose: no ban,
// kick, admin/mod grants or anything else that changes server access.
// ERLC_COMMAND_ALLOWLIST (comma list, e.g. ":h,:m") replaces it when set.
const DEFAULT_ALLOWED_COMMANDS = [':h', ':m', ':pm', ':wanted', ':unwanted', ':jail', ':unjail', ':refresh'];

// Which permission each command needs. Anything else on the allowlist needs
// server.command.admin. Ranks get these keys from the permission config.
const COMMAND_PERMISSIONS = {
  ':h': 'server.command.basic',
  ':m': 'server.command.basic',
  ':pm': 'server.command.basic',
  ':refresh': 'server.command.basic',
  ':wanted': 'server.command.police',
  ':unwanted': 'server.command.police',
  ':jail': 'server.command.police',
  ':unjail': 'server.command.police',
};
const COMMAND_LEVELS = ['server.command.basic', 'server.command.police', 'server.command.admin'];

const MAX_COMMAND_LENGTH = 200;

function allowedCommands() {
  const fromEnv = String(process.env.ERLC_COMMAND_ALLOWLIST || '')
    .split(',')
    .map((name) => name.trim().toLowerCase())
    .filter(Boolean);
  return new Set(fromEnv.length ? fromEnv : DEFAULT_ALLOWED_COMMANDS);
}

/** The permission key a checked command needs. */
function commandPermission(command) {
  const name = String(command).trim().split(/\s+/)[0].toLowerCase();
  return COMMAND_PERMISSIONS[name] || 'server.command.admin';
}

/**
 * Checks one command string. Returns { ok: true, command } with the trimmed
 * command, or { ok: false, reason } when it must be refused.
 */
function checkCommand(raw) {
  if (typeof raw !== 'string') return { ok: false, reason: 'missing_command' };
  const command = raw.trim();
  if (!command) return { ok: false, reason: 'missing_command' };
  if (command.length > MAX_COMMAND_LENGTH) return { ok: false, reason: 'command_too_long' };
  // One command per request: no newlines or other control characters.
  if (/[\u0000-\u001f\u007f]/.test(command)) return { ok: false, reason: 'invalid_characters' };
  const name = command.split(/\s+/)[0].toLowerCase();
  if (!allowedCommands().has(name)) return { ok: false, reason: 'command_not_allowed' };
  return { ok: true, command };
}

async function auditCommand(db, req, entry) {
  const who = {
    accountId: req.account?.accountId ?? null,
    robloxId: req.robloxUser?.id ?? null,
  };
  const log = entry.type === 'server_command_run' ? logger.info : logger.warn;
  log(`[ServerCommand] ${entry.type}`, { ...who, ...entry }, req.id);
  if (db) await accounts.audit(db, { ...entry, ...who });
}

module.exports = {
  DEFAULT_ALLOWED_COMMANDS,
  COMMAND_PERMISSIONS,
  COMMAND_LEVELS,
  MAX_COMMAND_LENGTH,
  allowedCommands,
  commandPermission,
  checkCommand,
  auditCommand,
};
