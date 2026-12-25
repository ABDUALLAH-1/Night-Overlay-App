// ============================================================
// Night Town API - LiveKit Voice Token Service
// Safe token minting, grant assignment, track source permissions
// ============================================================

const { config } = require('../config');
const logger = require('../logger');

let livekit = null;
try {
  livekit = require('livekit-server-sdk');
} catch (err) {
  logger.warn('[LiveKit] livekit-server-sdk not available:', { error: err.message });
}

function isLiveKitAvailable() {
  return Boolean(livekit && config.livekit.configured);
}

function buildGrant(room) {
  return {
    room,
    roomJoin: true,
    canSubscribe: true,
    canPublish: true,
    canPublishData: true,
    ...(livekit && livekit.TrackSource ? { canPublishSources: [livekit.TrackSource.MICROPHONE] } : {}),
    canUpdateOwnMetadata: true,
  };
}

async function mintToken({ identity, name, room, ttl = '6h', metadata = '' }) {
  if (!isLiveKitAvailable()) {
    throw new Error('voice_not_configured');
  }

  const at = new livekit.AccessToken(config.livekit.apiKey, config.livekit.apiSecret, {
    identity,
    name: name || identity,
    ttl,
    metadata: metadata ? String(metadata).slice(0, 256) : undefined,
  });

  at.addGrant(buildGrant(room));
  const jwt = await at.toJwt();

  return {
    token: jwt,
    url: config.livekit.url,
    room,
    identity,
  };
}

/** Tells one participant of `room` to look at `topic` now. A hint: the app also polls. */
async function sendHint(room, identity, topic, message) {
  if (!isLiveKitAvailable() || !livekit.RoomServiceClient) return;
  const client = new livekit.RoomServiceClient(
    config.livekit.url.replace(/^ws/, 'http'),
    config.livekit.apiKey,
    config.livekit.apiSecret
  );
  await client.sendData(room, new TextEncoder().encode(JSON.stringify(message)), livekit.DataPacket_Kind.RELIABLE, {
    // No identity: everyone in the room.
    ...(identity ? { destinationIdentities: [identity] } : {}),
    topic,
  });
}

module.exports = {
  sendHint,
  isLiveKitAvailable,
  mintToken,
  buildGrant,
};
