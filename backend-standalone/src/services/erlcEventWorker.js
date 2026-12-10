// ============================================================
// Night Town API - ER:LC State Diffing & Presence Worker
// Compares state snapshots every 15s to detect joins, leaves, and team changes
// ============================================================

const { getDb } = require('../db');
const logger = require('../logger');
const { fetchLiveServerData, isErlcConfigured } = require('./erlcService');

const TICK_INTERVAL_MS = 15000; // 15 seconds

class ErlcEventWorker {
  constructor() {
    this.previousPlayers = new Map(); // robloxId -> player
    this.previousVehicles = new Set(); // string key -> vehicle
    this.isRunning = false;
    this.timer = null;
    this.onJoinListeners = [];
    this.onLeaveListeners = [];
    this.onTickListeners = [];
    this.stats = {
      ticksRun: 0,
      totalJoinsDetected: 0,
      totalLeavesDetected: 0,
      lastTickAt: null,
      lastError: null,
    };
  }

  onPlayerJoin(fn) { this.onJoinListeners.push(fn); }
  onPlayerLeave(fn) { this.onLeaveListeners.push(fn); }
  onTick(fn) { this.onTickListeners.push(fn); }

  parsePlayer(entry) {
    if (!entry) return null;
    let username = 'Unknown';
    let robloxId = '';
    let team = 'Civilian';
    let permission = 'Normal';
    let callSign = null;

    if (typeof entry === 'string') {
      const parts = entry.split(':');
      username = parts[0] ? parts[0].trim() : 'Unknown';
      robloxId = parts[1] ? parts[1].trim() : username;
    } else if (typeof entry.Player === 'string') {
      const parts = entry.Player.split(':');
      username = parts[0] ? parts[0].trim() : 'Unknown';
      robloxId = parts[1] ? parts[1].trim() : username;
      team = entry.Team || 'Civilian';
      permission = entry.Permission || 'Normal';
      callSign = entry.CallSign || null;
    } else {
      username = entry.username || entry.PlayerName || 'Unknown';
      robloxId = String(entry.id || entry.userId || entry.robloxId || username);
      team = entry.team || entry.Team || 'Civilian';
      permission = entry.permission || entry.Permission || 'Normal';
      callSign = entry.callSign || entry.CallSign || null;
    }

    return { username, robloxId, team, permission, callSign };
  }

  start() {
    if (this.isRunning) return;
    this.isRunning = true;
    logger.info('[ERLC-Worker] Starting State Diffing presence worker (interval: 15s)...');

    // Run first tick immediately after slight delay
    setTimeout(() => this.runTick(), 1000);
    this.timer = setInterval(() => this.runTick(), TICK_INTERVAL_MS);
    if (this.timer.unref) this.timer.unref();
  }

  stop() {
    if (!this.isRunning) return;
    this.isRunning = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    logger.info('[ERLC-Worker] Stopped State Diffing presence worker');
  }

  async runTick() {
    if (!this.isRunning || !isErlcConfigured()) return;

    try {
      const data = await fetchLiveServerData();
      const currentList = Array.isArray(data.players) ? data.players : [];
      const currentMap = new Map();

      for (const raw of currentList) {
        const p = this.parsePlayer(raw);
        if (p && p.robloxId) {
          currentMap.set(p.robloxId, p);
        }
      }

      const joined = [];
      const left = [];

      // Detect joins
      for (const [id, player] of currentMap.entries()) {
        if (!this.previousPlayers.has(id)) {
          joined.push(player);
        }
      }

      // Detect leaves
      for (const [id, player] of this.previousPlayers.entries()) {
        if (!currentMap.has(id)) {
          left.push(player);
        }
      }

      // Update state cache
      this.previousPlayers = currentMap;
      this.stats.ticksRun++;
      this.stats.lastTickAt = new Date().toISOString();
      this.stats.totalJoinsDetected += joined.length;
      this.stats.totalLeavesDetected += left.length;

      // Sync Presence to MongoDB
      await this._syncPresenceToDb(joined, left, currentMap);

      // Trigger joined listeners
      for (const p of joined) {
        for (const listener of this.onJoinListeners) {
          try { await listener(p); } catch (e) { logger.warn('[ERLC-Worker] Join listener error:', { error: e.message }); }
        }
      }

      // Trigger left listeners
      for (const p of left) {
        for (const listener of this.onLeaveListeners) {
          try { await listener(p); } catch (e) { logger.warn('[ERLC-Worker] Leave listener error:', { error: e.message }); }
        }
      }

      // Trigger general tick listeners
      for (const listener of this.onTickListeners) {
        try { await listener({ currentMap, joined, left }); } catch (e) { logger.warn('[ERLC-Worker] Tick listener error:', { error: e.message }); }
      }

      if (joined.length > 0 || left.length > 0) {
        logger.info(`[ERLC-Worker] Diff detected: +${joined.length} joined, -${left.length} left (current: ${currentMap.size})`);
      }
    } catch (err) {
      this.stats.lastError = err.message;
      logger.warn('[ERLC-Worker] Error running state diff tick:', { error: err.message });
    }
  }

  async _syncPresenceToDb(joined, left, currentMap) {
    try {
      const db = getDb();
      if (!db) return;

      const characters = db.collection('characters');
      const now = new Date();

      // Mark joined as inGame: true
      if (joined.length > 0) {
        const joinedIds = joined.map(p => p.robloxId);
        await characters.updateMany(
          { robloxId: { $in: joinedIds } },
          { $set: { inGame: true, lastSeenAt: now } }
        );
      }

      // Mark left as inGame: false
      if (left.length > 0) {
        const leftIds = left.map(p => p.robloxId);
        await characters.updateMany(
          { robloxId: { $in: leftIds } },
          { $set: { inGame: false, lastSeenAt: now } }
        );
      }

      // Refresh lastSeenAt for active players every 4th tick (~1 min)
      if (this.stats.ticksRun % 4 === 0 && currentMap.size > 0) {
        const activeIds = Array.from(currentMap.keys());
        await characters.updateMany(
          { robloxId: { $in: activeIds } },
          { $set: { inGame: true, lastSeenAt: now } }
        );
      }
    } catch (err) {
      logger.warn('[ERLC-Worker] DB Presence sync warning:', { error: err.message });
    }
  }

  getStats() {
    return {
      ...this.stats,
      activePlayersInCache: this.previousPlayers.size,
      isRunning: this.isRunning,
    };
  }
}

const erlcEventWorker = new ErlcEventWorker();

module.exports = {
  ErlcEventWorker,
  erlcEventWorker,
};
