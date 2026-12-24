// ============================================================
// Night Town API - ER:LC Timestamp Cursor Log Ingestor
// Ingests in-game 911 calls into the dispatch board and kill logs into MDT Incidents
// Uses persistent cursor timestamps to eliminate duplicate records
// ============================================================

const { getDb } = require('../db');
const logger = require('../logger');
const { fetchLiveServerData, fetchKillLogs, isErlcConfigured } = require('./erlcService');
const { ingestEmergencyCalls } = require('./dispatch');

const INGEST_INTERVAL_MS = 20000; // Poll logs every 20 seconds

class ErlcLogIngestor {
  constructor() {
    this.isRunning = false;
    this.timer = null;
    this.stats = {
      ticksRun: 0,
      emergencyCallsIngested: 0,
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
        this.ingestEmergencyCalls(),
        this.ingestKillLogs(),
      ]);

      this.stats.ticksRun++;
      this.stats.lastIngestAt = new Date().toISOString();
    } catch (err) {
      this.stats.lastError = err.message;
      logger.warn('[ERLC-Ingestor] Log ingest tick error:', { error: err.message });
    }
  }

  // Moderator calls (ModCalls) are for staff, not 911, and are not stored.
  async ingestEmergencyCalls() {
    const data = await fetchLiveServerData();
    const db = getDb();
    if (!db) return;
    const stored = await ingestEmergencyCalls(db, data.emergencyCalls, data.players);
    if (stored) {
      this.stats.emergencyCallsIngested += stored;
      logger.info(`[ERLC-Ingestor] Added ${stored} emergency calls to the dispatch board`);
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
