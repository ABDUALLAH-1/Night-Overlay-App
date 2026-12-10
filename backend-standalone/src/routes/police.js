// ============================================================
// Night Town API - Police Hub & Live Patrol Events (SSE)
// Real-time duty tracking, active unit status & panic alarms
// ============================================================

const express = require('express');
const logger = require('../logger');

const router = express.Router();

// In-memory active police roster and SSE clients
const sseClients = new Set();

let activeOfficers = [
  {
    pid: 1,
    name: 'Officer John Davis',
    callsign: '1-A-12',
    rank: 'Officer',
    dept: 'LCPD',
    status: '10-8', // Available
    subdivision: 'Patrol',
    duty: true,
    channel: 1,
    self: false,
  },
  {
    pid: 2,
    name: 'Sgt. Sarah Miller',
    callsign: '1-S-04',
    rank: 'Sergeant',
    dept: 'LCSO',
    status: '10-6', // Busy
    subdivision: 'Traffic',
    duty: true,
    channel: 1,
    self: false,
  },
];

let activeMe = {
  pid: 99,
  name: 'Officer Alex Miller',
  callsign: '1-A-99',
  rank: 'Officer',
  dept: 'LCPD',
  status: '10-8',
  subdivision: 'Patrol',
  duty: true,
  channel: 1,
  self: true,
};

function broadcastState() {
  const payload = JSON.stringify({
    officers: [...activeOfficers, activeMe],
    me: activeMe,
  });

  for (const res of sseClients) {
    try {
      res.write(`event: state\ndata: ${payload}\n\n`);
    } catch {
      sseClients.delete(res);
    }
  }
}

function broadcastNotify(message, tone = 'primary') {
  const payload = JSON.stringify({ message, tone });
  for (const res of sseClients) {
    try {
      res.write(`event: notify\ndata: ${payload}\n\n`);
    } catch {
      sseClients.delete(res);
    }
  }
}

/**
 * GET /api/police/config
 */
router.get('/api/police/config', (req, res) => {
  res.json({
    success: true,
    officers: [...activeOfficers, activeMe],
    me: activeMe,
    departments: ['LCPD', 'LCSO', 'DOT'],
  });
});

/**
 * GET /api/police/events (Server-Sent Events)
 */
router.get('/api/police/events', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  sseClients.add(res);

  // Send initial state immediately
  res.write(
    `event: state\ndata: ${JSON.stringify({
      officers: [...activeOfficers, activeMe],
      me: activeMe,
    })}\n\n`
  );

  // Heartbeat ping every 15 seconds
  const heartbeat = setInterval(() => {
    try {
      res.write(':keepalive\n\n');
    } catch {
      clearInterval(heartbeat);
      sseClients.delete(res);
    }
  }, 15000);

  req.on('close', () => {
    clearInterval(heartbeat);
    sseClients.delete(res);
  });
});

/**
 * POST /api/police/:endpoint
 */
router.post('/api/police/:endpoint', (req, res) => {
  const endpoint = req.params.endpoint;
  const body = req.body || {};

  if (endpoint === 'duty') {
    activeMe.duty = !activeMe.duty;
    activeMe.status = activeMe.duty ? '10-8' : '10-7';
    broadcastState();
    broadcastNotify(activeMe.duty ? 'You are now 10-8 (On Duty)' : 'You are now 10-7 (Off Duty)', 'primary');
    return res.json({ ok: true, message: activeMe.duty ? 'Went On Duty' : 'Went Off Duty' });
  }

  if (endpoint === 'callsign') {
    if (body.callsign) {
      activeMe.callsign = String(body.callsign).trim();
      broadcastState();
      return res.json({ ok: true, message: `Callsign set to ${activeMe.callsign}` });
    }
    return res.status(400).json({ ok: false, message: 'Invalid callsign' });
  }

  if (endpoint === 'commander') {
    activeMe.rank = 'Commander';
    broadcastState();
    broadcastNotify('Assumed Incident Commander role', 'primary');
    return res.json({ ok: true, message: 'Assumed Commander Role' });
  }

  if (endpoint === 'dispatch') {
    broadcastNotify('Dispatch alert broadcast to all units', 'primary');
    return res.json({ ok: true, message: 'Dispatch Broadcast Sent' });
  }

  if (endpoint === 'break') {
    const mins = Number(body.minutes) || 15;
    activeMe.status = '10-7';
    broadcastState();
    broadcastNotify(`Officer on break for ${mins} minutes`, 'warning');
    return res.json({ ok: true, message: `Break started (${mins}m)` });
  }

  if (endpoint === 'profile') {
    if (body.subdivision) activeMe.subdivision = body.subdivision;
    if (body.rank) activeMe.rank = body.rank;
    broadcastState();
    return res.json({ ok: true, message: 'Profile updated' });
  }

  // Generic fallback
  broadcastState();
  res.json({ ok: true, message: 'Action processed successfully' });
});

module.exports = router;
