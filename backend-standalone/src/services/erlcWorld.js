// ============================================================
// Night Town API - What ER:LC says about the world (docs/PHONE.md, part 6)
// Which of an account's cars are spawned, and the weather and time. The API
// has no weather value, so it is the last :weather / :time command seen.
// ============================================================

const erlc = require('./erlcService');

const LOG_CACHE_MS = 30 * 1000;
const fail = (status, error, message) => ({ status, body: { success: false, error, message } });

let source = erlc;
let seen = { weather: null, time: null };
let readAt = 0;

/** Tests only: a stand-in for ER:LC; no argument restores it. Clears the memory. */
function setSource(fake) {
  source = fake || erlc;
  seen = { weather: null, time: null };
  readAt = 0;
}

/** The last value of each, kept after the command drops out of the logs. */
async function weather(now = Date.now()) {
  if (now - readAt >= LOG_CACHE_MS) {
    readAt = now;
    const logs = [...(await source.fetchCommandLogs())].sort((a, b) => (Number(a.Timestamp) || 0) - (Number(b.Timestamp) || 0));
    for (const log of logs) {
      const match = /^:(weather|time)\s+([a-z0-9:]{1,20})\s*$/i.exec(String(log.Command || '').trim());
      if (match) seen = { ...seen, [match[1].toLowerCase()]: match[2].toLowerCase() };
    }
  }
  return { status: 200, body: { success: true, ...seen } };
}

/** The cars `username` has spawned right now. ER:LC knows the account only. */
async function spawnedVehicles(username) {
  const data = await source.fetchLiveServerData();
  // An empty answer also means ER:LC could not be read: don't claim "none".
  if (!data?.players?.length) return fail(503, 'erlc_unavailable', 'The game server cannot be read right now.');
  const mine = String(username || '').toLowerCase();
  const vehicles = (data.vehicles || [])
    .filter((v) => mine && String(v.Owner || '').toLowerCase() === mine)
    .map((v) => ({ name: String(v.Name || ''), plate: String(v.Plate || ''), color: String(v.ColorName || '') }));
  return { status: 200, body: { success: true, vehicles } };
}

module.exports = { weather, spawnedVehicles, setSource };
