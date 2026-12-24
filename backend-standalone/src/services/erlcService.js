// ============================================================
// Night Town API - ER:LC Live Data Service (Upgraded with SWR Cache & v2 Consolidated Include)
// In-memory SWR caching, token-bucket queuing, upstream error tolerance
// ============================================================

const { config } = require('../config');
const logger = require('../logger');
const { erlcQueue } = require('./erlcQueue');
const { cacheService } = require('./cacheService');

const CACHE_KEY = 'erlc:server:live';
const SWR_STALE_MS = 4000;   // Serve stale while revalidating after 4s
const SWR_EXPIRE_MS = 30000; // Hard expire after 30s

let localServerCacheRef = null;
let liveServerInflight = null;

function isErlcConfigured() {
  return config.erlc.configured;
}

// Background revalidation helper with consolidated v2 includes (saves 66% API quota)
async function revalidateLiveServer() {
  if (liveServerInflight) return liveServerInflight;

  liveServerInflight = (async () => {
    try {
      const raw = await erlcQueue.sendRequest('/server?Players=true&Vehicles=true&ModCalls=true&KillLogs=true&EmergencyCalls=true');
      const data = {
        players: Array.isArray(raw.Players) ? raw.Players : [],
        vehicles: Array.isArray(raw.Vehicles) ? raw.Vehicles : [],
        modCalls: Array.isArray(raw.ModCalls) ? raw.ModCalls : [],
        killLogs: Array.isArray(raw.KillLogs) ? raw.KillLogs : [],
        emergencyCalls: Array.isArray(raw.EmergencyCalls) ? raw.EmergencyCalls : [],
        currentPlayers: typeof raw.CurrentPlayers === 'number' ? raw.CurrentPlayers : (raw.Players ? raw.Players.length : 0),
        maxPlayers: typeof raw.MaxPlayers === 'number' ? raw.MaxPlayers : 50,
        serverName: raw.Name || 'Night Town RP',
      };
      const cachePayload = { data, timestamp: Date.now() };
      localServerCacheRef = cachePayload;
      await cacheService.set(CACHE_KEY, cachePayload, Math.ceil(SWR_EXPIRE_MS / 1000));
      return data;
    } catch (err) {
      logger.warn('[ERLC-Service] Revalidation failed:', { error: err.message });
      const cached = (await cacheService.get(CACHE_KEY)) || localServerCacheRef;
      if (cached) return cached.data;
      return { players: [], vehicles: [], modCalls: [], killLogs: [], emergencyCalls: [], currentPlayers: 0, maxPlayers: 50 };
    } finally {
      liveServerInflight = null;
    }
  })();

  return liveServerInflight;
}

async function fetchLiveServerData() {
  if (!config.erlc.configured) {
    return { players: [], vehicles: [], modCalls: [], killLogs: [], emergencyCalls: [], currentPlayers: 0, maxPlayers: 50 };
  }

  const now = Date.now();
  const cached = (await cacheService.get(CACHE_KEY)) || localServerCacheRef;

  // If cache is fresh, return immediately
  if (cached && now - cached.timestamp < SWR_STALE_MS) {
    localServerCacheRef = cached;
    return cached.data;
  }

  // Stale-While-Revalidate: return stale data immediately and revalidate in background
  if (cached && now - cached.timestamp < SWR_EXPIRE_MS) {
    localServerCacheRef = cached;
    revalidateLiveServer().catch(() => {});
    return cached.data;
  }

  // Hard expired or initial fetch: await revalidation
  return revalidateLiveServer();
}

async function fetchModCalls() {
  const data = await fetchLiveServerData();
  return data.modCalls || [];
}

async function fetchKillLogs() {
  const data = await fetchLiveServerData();
  return data.killLogs || [];
}

async function fetchCommandLogs() {
  if (!config.erlc.configured) return [];
  try {
    const raw = await erlcQueue.sendRequest('/server?CommandLogs=true');
    return Array.isArray(raw.CommandLogs) ? raw.CommandLogs : [];
  } catch (err) {
    logger.warn('[ERLC-Service] Failed to fetch commandlogs:', { error: err.message });
    return [];
  }
}

async function runServerCommand(command) {
  if (!config.erlc.configured) {
    throw new Error('ERLC is not configured');
  }
  return erlcQueue.executeCommand(command);
}

function getErlcStatus() {
  return {
    configured: isErlcConfigured(),
    cached: Boolean(localServerCacheRef),
    cacheAgeMs: localServerCacheRef ? Date.now() - localServerCacheRef.timestamp : null,
    cacheMode: cacheService.getMode(),
    queueTokens: erlcQueue.tokens,
    queueWaiting: erlcQueue.waitQueue.length,
    commandsPending: erlcQueue.commandQueue.length,
  };
}

module.exports = {
  isErlcConfigured,
  fetchLiveServerData,
  fetchModCalls,
  fetchKillLogs,
  fetchCommandLogs,
  runServerCommand,
  getErlcStatus,
};
