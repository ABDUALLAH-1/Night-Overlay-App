/* Radio bridge: the compiled UI still talks "NUI" (fetch https://<resource>/<event> + window messages).
   This file answers those calls with LiveKit instead of FiveM, and adds the PTT button + rebindable key. */
(() => {
  'use strict';
  const LK = window.LivekitClient;
  const RES = 'nightos_radio';
  const LEGACY_RES = 'dusa_radio';
  const SLOTS = 4;
  const COLORS = { amber: '#3d65e8', green: '#35BC4B', blue: '#388EC9', red: '#D44747', purple: '#9853C9', white: '#DEDDDD' };
  const ERR = new Set(['invalid_payload', 'busy', 'timeout', 'forbidden', 'invalid_frequency', 'slot_occupied', 'slot_empty', 'no_empty_slot',
    'channel_not_found', 'frequency_exists', 'password_required', 'invalid_password', 'not_owner', 'channel_in_use', 'voice_rejected', 'invalid_profile']);
  const OPEN_KEY = 'F9';

  const store = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch { /* ignore */ } return null; };
  const rnd = () => Math.random().toString(36).slice(2, 10).padEnd(8, '0');
  const TAB = rnd(); // per-tab id: several tabs of one browser can be on the radio at once
  const uid = store('radio_uid') || (() => { const v = rnd(); store('radio_uid', v); return v; })();
  const clip = (s, n) => Array.from(String(s)).slice(0, n).join('');
  const fail = (code) => Object.assign(new Error(code), { code });

  let profile = JSON.parse(store('radio_profile') || 'null') || { displayName: `Operator-${uid.slice(0, 4)}`, statusColor: 'amber', badge: '' };
  let audio = JSON.parse(store('radio_audio') || 'null') || { volume: 50, outputMuted: false, transmitMuted: false, micClicks: true };
  let pttKey = store('radio_ptt_key') || 'KeyG';
  const slots = Array(SLOTS).fill(null);
  let active = null, visible = true, revision = 1, pttDown = false, binding = false;

  const CONFIG = {
    debug: false, locale: 'en', frequency: { min: 1, max: 999.99, passwordsEnabled: true }, directory: { showMemberCount: true },
    layout: { device: { uiScale: 1.3, rightOffsetPx: 0, bottomOffsetPx: 24 }, roster: { leftPercent: 4.5, topPercent: 7.5, scale: 0.42 } },
    memberColors: COLORS,
  };

  // ---------- helpers ----------
  const emit = (m) => window.postMessage(m, '*');
  const meta = () => JSON.stringify({ statusColor: profile.statusColor, badge: profile.badge });
  const cleanBadge = (b) => String(b || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 3);

  async function api(url, opts = {}) {
    const r = await _fetch(url, { headers: { 'Content-Type': 'application/json' }, ...opts });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw fail(ERR.has(j.error) ? j.error : 'internal_error');
    return j;
  }

  function member(p, self) {
    let m = {};
    try { m = JSON.parse(p.metadata || '{}'); } catch { /* ignore */ }
    return {
      id: p.identity, name: clip(p.name || p.identity, 24) || 'Unknown',
      speaking: self ? pttDown && p.isSpeaking !== false : !!p.isSpeaking, isSelf: self,
      statusColor: COLORS[m.statusColor] ? m.statusColor : 'amber', badge: cleanBadge(m.badge),
    };
  }
  function snapshot() {
    const out = slots.map((s, i) => !s
      ? { channelId: null, frequency: null, name: null, badge: null, profile: null, state: 'empty', members: [] }
      : { channelId: s.id, frequency: s.frequency, name: s.name, badge: s.badge, profile: { ...profile },
          state: i === active ? 'active' : 'standby',
          members: [member(s.room.localParticipant, true), ...[...s.room.remoteParticipants.values()].map((p) => member(p, false))] });
    return { slots: out, activeSlot: out.some((s) => s.state !== 'empty') ? active : null };
  }
  let snapTimer = 0;
  const sendSnapshot = () => { if (!snapTimer) snapTimer = setTimeout(() => { snapTimer = 0; emit({ type: 'radio:setSnapshot', snapshot: snapshot() }); }, 40); };
  const sendAudio = () => { store('radio_audio', JSON.stringify(audio)); emit({ type: 'radio:setAudioState', audio: { ...audio } }); };
  async function sendDirectory() {
    const { channels } = await api('/api/channels');
    emit({ type: 'radio:setFrequencyDirectory', channels });
  }
  const setVisible = (v) => { visible = v; revision += 1; emit({ type: 'radio:setVisible', visible, revision }); };

  // ---------- audio (mic clicks, remote playback) ----------
  let actx;
  function click(on) {
    if (!audio.micClicks) return;
    try {
      actx ||= new AudioContext();
      const o = actx.createOscillator(), g = actx.createGain();
      o.frequency.value = on ? 1400 : 900; g.gain.value = 0.1;
      o.connect(g).connect(actx.destination); o.start(); o.stop(actx.currentTime + 0.05);
    } catch { /* ignore */ }
  }
  const applyAudio = () => slots.forEach((s) => s && s.els.forEach((e) => { e.volume = audio.volume / 100; e.muted = audio.outputMuted; }));

  // ---------- push to talk ----------
  function setPtt(on) {
    const s = slots[active];
    if (on === pttDown || (on && (!s || !s.pub || audio.transmitMuted))) return;
    pttDown = on;
    if (s && s.pub) (on ? s.pub.unmute() : s.pub.mute()).catch(() => {});
    click(on); sendSnapshot(); pttUpdate();
  }

  // ---------- slots ----------
  async function join(body, preferred) {
    const t = await api('/api/join', { method: 'POST', body: JSON.stringify({ ...body, name: profile.displayName, tab: TAB, metadata: meta() }) });
    let idx = slots.findIndex((s) => s && s.id === t.channel.id);
    if (idx >= 0) throw fail('slot_occupied');
    idx = preferred ?? slots.findIndex((s) => !s);
    if (idx < 0) throw fail('no_empty_slot');
    if (slots[idx]) throw fail('slot_occupied');

    const room = new LK.Room();
    const slot = { id: t.channel.id, frequency: t.channel.frequency, name: t.channel.name, badge: t.channel.badge, room, els: [], pub: null };
    const refresh = () => sendSnapshot();
    room.on(LK.RoomEvent.TrackSubscribed, (track) => {
      if (track.kind !== 'audio') return;
      const el = track.attach(); el.style.display = 'none'; document.body.appendChild(el); slot.els.push(el); applyAudio();
    });
    room.on(LK.RoomEvent.TrackUnsubscribed, (track) => track.detach().forEach((e) => { e.remove(); slot.els = slot.els.filter((x) => x !== e); }));
    [LK.RoomEvent.ParticipantConnected, LK.RoomEvent.ParticipantDisconnected, LK.RoomEvent.ActiveSpeakersChanged,
      LK.RoomEvent.ParticipantMetadataChanged, LK.RoomEvent.ParticipantNameChanged].forEach((e) => room.on(e, refresh));
    room.on(LK.RoomEvent.Disconnected, () => { if (slots[idx] && slots[idx].room === room) drop(idx); });
    try {
      await room.connect(t.url, t.token);
      await room.startAudio().catch(() => {});
    } catch (e) {
      room.disconnect();
      throw fail('voice_rejected');
    }
    // A missing/denied microphone must not kill the whole radio: keep the room
    // connected so the operator can still listen, and leave `pub` null so PTT
    // stays disabled instead of throwing on every key press.
    try {
      await room.localParticipant.setMicrophoneEnabled(true); // opened once, muted until PTT
      const pub = room.localParticipant.getTrackPublication(LK.Track.Source.Microphone);
      if (pub) {
        slot.pub = pub;
        await pub.mute().catch(() => {});
      } else {
        await room.localParticipant.setMicrophoneEnabled(false).catch(() => {});
        slot.pub = null;
      }
    } catch {
      slot.pub = null;
    }
    slots[idx] = slot;
    if (active === null) active = idx;
    sendSnapshot(); pttUpdate(); sendDirectory().catch(() => {});
  }
  function drop(idx) {
    const s = slots[idx]; if (!s) return;
    if (idx === active) setPtt(false);
    slots[idx] = null;
    s.els.forEach((e) => e.remove());
    s.room.disconnect();
    if (active === idx) { const n = slots.findIndex(Boolean); active = n < 0 ? null : n; }
    sendSnapshot(); pttUpdate(); sendDirectory().catch(() => {});
  }

  // ---------- NUI endpoints ----------
  const H = {
    'radio:visibilityReady': async () => { // UI subscribed: push the initial state
      emit({ type: 'radio:setRuntimeConfig', config: CONFIG }); sendAudio();
      emit({ type: 'radio:setVisible', visible, revision }); sendSnapshot(); sendDirectory().catch(() => {});
    },
    'radio:getFrequencies': () => sendDirectory(),
    'radio:connect': ({ slot, frequency }) => {
      if (!Number.isInteger(slot) || slot < 0 || slot >= SLOTS) throw fail('invalid_payload');
      return join({ frequency }, slot);
    },
    'radio:joinFrequency': ({ channelId }) => join({ channelId }),
    'radio:joinProtectedFrequency': ({ channelId, password }) => join({ channelId, password }),
    'radio:createFrequency': async ({ frequency, password }) => {
      await api('/api/channels', { method: 'POST', body: JSON.stringify({ frequency, password: password || '' }) });
      await sendDirectory();
    },
    'radio:deleteFrequency': async ({ channelId }) => {
      await api(`/api/channels/${encodeURIComponent(channelId)}`, { method: 'DELETE' });
      await sendDirectory();
    },
    'radio:disconnect': ({ slot }) => { if (!slots[slot]) throw fail('slot_empty'); drop(slot); },
    'radio:selectFrequency': ({ slot }) => {
      if (!slots[slot]) throw fail('slot_empty');
      setPtt(false); active = slot; sendSnapshot(); pttUpdate();
    },
    'radio:setVolume': ({ volume }) => { audio.volume = Math.max(0, Math.min(100, Math.round(volume))); applyAudio(); sendAudio(); },
    'radio:setOutputMuted': ({ muted }) => { audio.outputMuted = !!muted; applyAudio(); sendAudio(); },
    'radio:setTransmitMuted': ({ muted }) => { audio.transmitMuted = !!muted; if (muted) setPtt(false); sendAudio(); pttUpdate(); },
    'radio:setMicClicks': ({ enabled }) => { audio.micClicks = !!enabled; sendAudio(); },
    'radio:updateProfile': ({ profile: p }) => {
      if (!p || !Array.from(p.displayName || '').length || Array.from(p.displayName).length > 24 || !COLORS[p.statusColor]) throw fail('invalid_profile');
      profile = { displayName: p.displayName, statusColor: p.statusColor, badge: cleanBadge(p.badge) };
      store('radio_profile', JSON.stringify(profile));
      slots.forEach((s) => { if (s) { s.room.localParticipant.setName(profile.displayName); s.room.localParticipant.setMetadata(meta()); } });
      sendSnapshot();
    },
    'radio:close': () => {
      setVisible(false);
      window.parent.postMessage({ action: 'radio:close' }, window.location.origin);
    },
    'radio:ackVisibility': () => {},
    'radio:diagnostic': () => {},
  };

  const _fetch = window.fetch.bind(window);
  window.GetParentResourceName = () => RES;
  window.fetch = (input, init) => {
    const url = typeof input === 'string' ? input : input.url;
    const isNightOS = typeof url === 'string' && url.startsWith(`https://${RES}/`);
    const isLegacy = typeof url === 'string' && url.startsWith(`https://${LEGACY_RES}/`);
    const m = isNightOS
      ? url.slice(`https://${RES}/`.length)
      : isLegacy
        ? url.slice(`https://${LEGACY_RES}/`.length)
        : null;
    if (!m) return _fetch(input, init);
    let body = {};
    try { body = JSON.parse((init && init.body) || '{}'); } catch { /* ignore */ }
    const reply = (o) => new Response(JSON.stringify(o), { status: 200, headers: { 'Content-Type': 'application/json' } });
    return ready.then(() => (H[m] ? H[m](body || {}) : undefined))
      .then(() => reply({ ok: true }), (e) => reply({ ok: false, error: ERR.has(e && e.code) ? e.code : 'internal_error' }));
  };

  // ---------- Push to talk (global hotkey forwarded by NightRadio) ----------
  // The compiled UI has no PTT message of its own: the React shell owns the
  // global key (uiohook) and posts `radio:ptt` here, so PTT keeps working while
  // the Roblox window has focus. The in-page key listener below remains as a
  // fallback when the radio iframe itself is focused.
  function pttUpdate() {
    // Never leave the transmitter latched if the active slot disappeared or
    // the user muted transmission while the key was held.
    if (pttDown && (!slots[active] || !slots[active].pub || audio.transmitMuted)) {
      setPtt(false);
    }
  }

  window.addEventListener('message', (event) => {
    const message = event.data;
    if (!message || typeof message !== 'object') return;

    if (message.type === 'radio:show') {
      if (!visible) setVisible(true);
    } else if (message.type === 'radio:ptt') {
      setPtt(Boolean(message.active));
    } else if (message.type === 'radio:setPttKey' && typeof message.key === 'string' && message.key) {
      pttKey = message.key;
      store('radio_ptt_key', pttKey);
      pttUpdate();
    }
  });

  const typing = (t) => t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
  const endBind = (code) => { binding = false; if (code && code !== 'Escape') { pttKey = code; store('radio_ptt_key', code); } pttUpdate(); };
  window.addEventListener('keydown', (e) => {
    if (binding) { e.preventDefault(); e.stopPropagation(); endBind(e.code); return; } // any key (Esc cancels)
    if (e.code === pttKey) { if (typing(e.target) && e.key.length === 1) return; if (!e.repeat) setPtt(true); e.preventDefault(); }
    else if (e.code === OPEN_KEY && !e.repeat) setVisible(!visible);
  }, true);
  window.addEventListener('keyup', (e) => { if (e.code === pttKey) setPtt(false); }, true);
  window.addEventListener('mousedown', (e) => { // side / middle mouse buttons can be PTT keys too
    const code = `Mouse${e.button}`;
    if (binding) { if (e.button === 0 || e.button === 2) { if (!(keyBtn && keyBtn.contains(e.target))) endBind(null); } else { e.preventDefault(); endBind(code); } }
    else if (e.button !== 0 && e.button !== 2 && code === pttKey) { e.preventDefault(); setPtt(true); }
  }, true);
  window.addEventListener('mouseup', (e) => { if (`Mouse${e.button}` === pttKey) setPtt(false); }, true);
  window.addEventListener('blur', () => setPtt(false));

  // ---------- start ----------
  const domReady = document.body ? Promise.resolve() : new Promise((r) => document.addEventListener('DOMContentLoaded', r));
  const ready = domReady;
  pttUpdate();
})();
