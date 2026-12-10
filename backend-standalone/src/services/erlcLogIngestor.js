// ============================================================
// Night Town API - ER:LC Timestamp Cursor Log Ingestor
// Ingests in-game 911 calls and kill logs into MongoDB MDT Incidents
// Uses persistent cursor timestamps to eliminate duplicate records
// ============================================================

const { getDb } = require('../db');
const logger = require('../logger');
const { fetchModCalls, fetchKillLogs, isErlcConfigured } = require('./erlcService');

const INGEST_INTERVAL_MS = 20000; // Poll logs every 20 seconds

class ErlcLogIngestor {
  constructor() {
    this.isRunning = false;
    this.timer = null;
    this.stats = {
      ticksRun: 0,
      modcallsIngested: 0,
      killsIngested: 0,
      lastIngestAt: null,
      lastError: null,
    };
  }

  start() {
    if (this.isRunning) return;
    this.isRunning = true;
    logger.info('[ERLC-Ingestor] Starting Timestamp Cursor Log Ingestor (interval: 20s)...');

    // Run first ingest after 3 seconds
    setTimeout(() => this.runIngest(), 3000);
    this.timer = setInterval(() => this.runIngest(), INGEST_INTERVAL_MS);
    if (this.timer.unref) this.timer.unref();
  }

  stop() {
    if (!this.isRunning) return;
    this.isRunning = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    logger.info('[ERLC-Ingestor] Stopped Log Ingestor');
  }

  async getCursor(cursorId) {
    try {
      const db = getDb();
      if (!db) return 0;
      const doc = await db.collection('erlc_cursors').findOne({ _id: cursorId });
      return doc ? (doc.lastTimestamp || 0) : 0;
    } catch (_) {
      return 0;
    }
  }

  async updateCursor(cursorId, newTimestamp) {
    try {
      const db = getDb();
      if (!db || !newTimestamp) return;
      await db.collection('erlc_cursors').updateOne(
        { _id: cursorId },
        { $max: { lastTimestamp: newTimestamp }, $set: { updatedAt: new Date() } },
        { upsert: true }
      );
    } catch (err) {
      logger.warn(`[ERLC-Ingestor] Failed to update cursor ${cursorId}:`, { error: err.message });
    }
  }

  async runIngest() {
    if (!this.isRunning || !isErlcConfigured()) return;

    try {
      await Promise.all([
        this.ingestModCalls(),
        this.ingestKillLogs(),
      ]);

      this.stats.ticksRun++;
      this.stats.lastIngestAt = new Date().toISOString();
    } catch (err) {
      this.stats.lastError = err.message;
      logger.warn('[ERLC-Ingestor] Log ingest tick error:', { error: err.message });
    }
  }

  parseLocation(raw) {
    if (!raw) return { postal: '100', street: 'Liberty County', formatted: 'Liberty County (Postal 100)' };
    const postal = String(raw.PostalCode || raw.postal || raw.postalCode || '100');
    const street = String(raw.StreetName || raw.street || raw.streetName || 'Liberty County');
    return { postal, street, formatted: `${street} (Postal ${postal})` };
  }

  async ingestModCalls() {
    const lastTimestamp = await this.getCursor('modcalls');
    const rawCalls = await fetchModCalls();
    if (!Array.isArray(rawCalls) || rawCalls.length === 0) return;

    const db = getDb();
    if (!db) return;

    const newCalls = [];
    let maxTimestamp = lastTimestamp;

    for (const call of rawCalls) {
      const callTime = Number(call.timestamp || call.Timestamp || 0);
      if (callTime <= lastTimestamp) continue;

      if (callTime > maxTimestamp) maxTimestamp = callTime;

      let callerName = call.caller_username || call.CallerUsername || 'Citizen';
      let callerId = String(call.caller_id || call.CallerId || '');
      if (typeof call.Caller === 'string') {
        const parts = call.Caller.split(':');
        callerName = parts[0] || callerName;
        callerId = parts[1] || callerId;
      }

      const loc = this.parseLocation(call.Location || call.location);
      const incidentId = `INC-${Date.now().toString().slice(-4)}-${Math.floor(Math.random() * 900 + 100)}`;

      newCalls.push({
        incidentId,
        title: `911 Emergency Call: ${callerName}`,
        description: `Automated dispatch: Citizen ${callerName} called 911 in ER:LC. Location: ${loc.formatted}.`,
        location: loc.formatted,
        postalCode: loc.postal,
        streetName: loc.street,
        caller: callerName,
        callerRobloxId: callerId,
        status: 'OPEN',
        priority: 'HIGH',
        source: 'ERLC_911',
        officersInvolved: [],
        createdAt: new Date(callTime * 1000 || Date.now()),
        updatedAt: new Date(),
      });
    }

    if (newCalls.length > 0) {
      await db.collection('mdt_incidents').insertMany(newCalls);
      await this.updateCursor('modcalls', maxTimestamp);
      this.stats.modcallsIngested += newCalls.length;
      logger.info(`[ERLC-Ingestor] Ingested ${newCalls.length} new 911 calls into MDT Incidents (maxTs: ${maxTimestamp})`);
    }
  }

  async ingestKillLogs() {
    const lastTimestamp = await this.getCursor('killlogs');
    const rawKills = await fetchKillLogs();
    if (!Array.isArray(rawKills) || rawKills.length === 0) return;

    const db = getDb();
    if (!db) return;

    const newIncidents = [];
    let maxTimestamp = lastTimestamp;

    for (const k of rawKills) {
      const killTime = Number(k.timestamp || k.Timestamp || 0);
      if (killTime <= lastTimestamp) continue;

      if (killTime > maxTimestamp) maxTimestamp = killTime;

      const killerName = k.killer_username || k.KillerUsername || 'Unknown Suspect';
      const killerId = String(k.killer_user_id || k.KillerUserId || '');
      const victimName = k.killed_username || k.KilledUsername || 'Victim';
      const victimId = String(k.killed_user_id || k.KilledUserId || '');

      const incidentId = `INC-HOM-${Date.now().toString().slice(-4)}-${Math.floor(Math.random() * 900 + 100)}`;

      newIncidents.push({
        incidentId,
        title: `Homicide Incident: ${victimName}`,
        description: `Automated telemetry report: Player ${victimName} was killed by ${killerName}. Investigation required.`,
        location: 'Liberty County',
        suspect: killerName,
        suspectRobloxId: killerId,
        victim: victimName,
        victimRobloxId: victimId,
        status: 'OPEN',
        priority: 'CRITICAL',
        source: 'ERLC_KILL_LOG',
        officersInvolved: [],
        createdAt: new Date(killTime * 1000 || Date.now()),
        updatedAt: new Date(),
      });
    }

    if (newIncidents.length > 0) {
      await db.collection('mdt_incidents').insertMany(newIncidents);
      await this.updateCursor('killlogs', maxTimestamp);
      this.stats.killsIngested += newIncidents.length;
      logger.info(`[ERLC-Ingestor] Ingested ${newIncidents.length} homicide records into MDT Incidents (maxTs: ${maxTimestamp})`);
    }
  }

  getStats() {
    return {
      ...this.stats,
      isRunning: this.isRunning,
    };
  }
}

const erlcLogIngestor = new ErlcLogIngestor();

module.exports = {
  ErlcLogIngestor,
  erlcLogIngestor,
};
