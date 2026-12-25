import { useEffect, useRef, useCallback, useState, useSyncExternalStore, type SyntheticEvent } from 'react';
import { PHONE_SIGNAL_EVENT, callCenter, toAppCall, toCall, toRecent } from '@/lib/phoneCall';
import {
  UPLOAD_PREFIX,
  catchUploads,
  compressPhoto,
  fromBase64,
  mediaBlob,
  mediaUrl,
  toAppMemo,
  toAppPhoto,
  toBase64,
  uploadMedia,
  waveformParam,
  type Media,
  type MediaPhone,
} from '@/lib/phoneMedia';
import { darkReportReason, toDarkConversation, toDarkMessage, toDarkPeer, toDarkProfile } from '@/lib/phoneDarkChat';
import { toAppArticle, toAppEvent } from '@/lib/phoneApps';
import { toAppListing, toAppMarketProfile } from '@/lib/phoneMarket';
import { MailIds, mailAddress, mailUsername, matchesMail, toAppMail } from '@/lib/phoneMail';
import {
  REPORT_REASONS,
  toSocialActivity,
  toSocialPost,
  toSocialProfile,
  toSocialReport,
  type SocialNames,
} from '@/lib/phoneSocial';
import { toAppPageProfile, toAppPost } from '@/lib/phonePages';
import { toCrewMembers, toCrewPings, toCrewState } from '@/lib/phoneCrew';
import { companyDirectory, toAppCompany, toAppRequest, toAppWork, type Row } from '@/lib/phoneCompanies';
import { NEW_MESSAGE_EVENT, digits, toAppConversation, toAppMessage, type Conversation } from '@/lib/phoneMessages';
import { motion } from 'framer-motion';
import { useRegisterWidgetRect } from '@/hooks/useRegisterWidgetRect';
import { postToFrame, useFrameCloseKeys, useFrameMessages, type FrameMessage } from '@/lib/frameBridge';
import type { CharacterData, CharacterFine, OwnedVehicle } from '@/types';
import { isPanelKeybind } from '@/lib/settingsStore';
import { activePhone, phoneDeviceId } from '@/lib/activePhone';

interface MoneyCallbackResult {
  success: boolean;
  error?: string;
}

interface NightPhoneProps {
  isOpen: boolean;
  onClose: () => void;
  character: CharacterData;
  onTransaction?: (
    type: 'withdraw' | 'deposit' | 'transfer',
    amount: number,
    target?: string
  ) => Promise<MoneyCallbackResult>;
  onPayFine?: (fineId: string) => Promise<MoneyCallbackResult>;
  /** Returns false when the player may not call. */
  canCall?: () => boolean;
  /** The server refused to dial: its error code. */
  onCallRefused?: (error: string) => void;
  /** A 911 report was sent, or refused with `error`. */
  onEmergency?: (error?: string) => void;
  /** Asks which service a 911 is for, then sends it. Without it the police get it. */
  onPickEmergency?: (send: (service: 'police' | 'medical') => void) => void;
  /** Whether the running phone app will ring an incoming call itself. */
  onRinger?: (ready: boolean) => void;
}

type PhoneCallbacks = Pick<
  NightPhoneProps,
  'onClose' | 'onTransaction' | 'onPayFine' | 'canCall' | 'onCallRefused' | 'onEmergency' | 'onPickEmergency' | 'onRinger'
>;

// ------------------------------------------------------------
// Phone bundle protocol: it posts { type: 'NUI_CALL', endpoint, data, id }
// and waits for { type: 'NUI_RESPONSE', id, response }. After 500 ms it gives
// up and uses its own fallback, so replies come from cached state where they can.
// ------------------------------------------------------------

type NuiResult = { success: boolean; data?: unknown; error?: string };
type NuiData = Record<string, any>;

const ok = (data: unknown = null): NuiResult => ({ success: true, data });
const fail = (error: string): NuiResult => ({ success: false, error });

/** Past this a reply may have missed the bundle's 500 ms window. */
const LATE_REPLY_MS = 400;
const BOOTSTRAP_WAIT_MS = 350;
const BILLING_PAGE_SIZE = 20;

// A phone with no saved settings skips the setup wizard; the phone fills
// every other setting with its own defaults.
const DEFAULT_PHONE_SETTINGS = { version: 1, settings: { setupCompleted: true, setupStep: 9, wallpaper: 'midnight' } };

const DEFAULT_PHONE_APPS = {
  claimedApps: [
    'banking',
    'garage',
    'billing',
    'crypto',
    'citymarkt',
    'skyride',
    'housing',
    'companies',
    'weather',
    'health',
    'citywarn',
    'fliptok',
    'picstagram',
    'music',
    'feather',
    'crewlink',
    'weazel-news',
    'darkchat',
    'snake',
    'memory',
    'number-merge',
    'minesweeper',
    'tower-stack',
    'sky-flappy',
    'neon-drop',
  ],
  homeLayout: null,
  launchCounts: {},
  uninstalledApps: [],
};

// ------------------------------------------------------------
// Backend: /api/phone/:citizenId/* (the desktop proxy adds the token)
// ------------------------------------------------------------

interface ApiResult {
  ok: boolean;
  status: number;
  body: Record<string, any>;
}

async function phoneApi(citizenId: string, path: string, method = 'GET', payload?: unknown): Promise<ApiResult> {
  try {
    const res = await fetch(`/api/phone/${encodeURIComponent(citizenId)}/${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', 'x-nightos-client': 'desktop' },
      body: payload === undefined ? undefined : JSON.stringify(payload),
    });
    const body = await res.json().catch(() => ({}));
    return { ok: res.ok && body.success !== false, status: res.status, body };
  } catch {
    return { ok: false, status: 0, body: { error: 'request_failed' } };
  }
}

const apiError = (r: ApiResult) => fail(typeof r.body.error === 'string' ? r.body.error : 'request_failed');

interface StoredContact {
  id: string;
  name: string;
  number: string;
  favorite: boolean;
  organization?: string;
  email?: string;
  notes?: string;
}

interface PhoneSecurity {
  enabled: boolean;
  length: number | null;
  lockedUntil: number;
}

interface PhoneState {
  imei: string | null;
  phoneNumber: string | null;
  namespaces: Record<string, { payload: unknown; revision: number }>;
  contacts: StoredContact[];
  notes: unknown[];
  security: PhoneSecurity;
  /** Someone else's phone whose passcode this holder has not entered yet. */
  locked: boolean;
}

const DEFAULT_SECURITY: PhoneSecurity = { enabled: false, length: null, lockedUntil: 0 };

function toPhoneState(body: Record<string, any>): PhoneState {
  return {
    imei: typeof body.imei === 'string' ? body.imei : null,
    phoneNumber: typeof body.phoneNumber === 'string' ? body.phoneNumber : null,
    namespaces: body.namespaces && typeof body.namespaces === 'object' ? body.namespaces : {},
    contacts: Array.isArray(body.contacts) ? body.contacts : [],
    notes: Array.isArray(body.notes) ? body.notes : [],
    security: body.security && typeof body.security === 'object' ? body.security : DEFAULT_SECURITY,
    locked: body.locked === true,
  };
}

/** The saved state of one phone, as the character holding it sees it, and the revisions the phone holds. */
class PhoneSession {
  readonly citizenId: string;
  state: PhoneState | null = null;
  revisions: Record<string, number> = {};
  booted = false;
  private loading: Promise<PhoneState | null> | null = null;
  private chains = new Map<string, Promise<unknown>>();

  /** Unknown until the server has named a phone item that had no device yet. */
  private deviceId: string | undefined;
  /** The server says this character does not hold the phone. */
  onGone: () => void = () => {};

  constructor(citizenId: string, deviceId?: string) {
    this.citizenId = citizenId;
    this.deviceId = deviceId;
  }

  get device() {
    return this.deviceId;
  }

  api(path: string, method = 'GET', payload?: unknown): Promise<ApiResult> {
    const query = this.deviceId ? `${path.includes('?') ? '&' : '?'}device=${encodeURIComponent(this.deviceId)}` : '';
    return phoneApi(this.citizenId, `${path}${query}`, method, payload);
  }

  load(): Promise<PhoneState | null> {
    const loading = this.api('state').then((r) => {
      if (r.ok) {
        this.state = toPhoneState(r.body);
        if (typeof r.body.deviceId === 'string') this.deviceId = r.body.deviceId;
      }
      if (r.status === 404 && r.body.error === 'phone_not_found') this.onGone();
      if (this.loading === loading) this.loading = null;
      return this.state;
    });
    this.loading = loading;
    return loading;
  }

  /** The state, loading it if needed; with `waitMs`, null when it takes longer. */
  ready(waitMs?: number): Promise<PhoneState | null> {
    if (this.state && !this.loading) return Promise.resolve(this.state);
    const pending = this.loading ?? this.load();
    if (waitMs === undefined) return pending;
    return Promise.race([pending, new Promise<null>((resolve) => setTimeout(() => resolve(null), waitMs))]);
  }

  /** Records that the phone now runs on `state`. */
  adopt(state: PhoneState | null) {
    this.booted = true;
    this.revisions = Object.fromEntries(Object.entries(state?.namespaces ?? {}).map(([ns, v]) => [ns, v.revision]));
  }

  /** Runs tasks with the same key one after another (saves of one namespace). */
  serialize<T>(key: string, task: () => Promise<T>): Promise<T> {
    const next = (this.chains.get(key) ?? Promise.resolve()).catch(() => undefined).then(task);
    this.chains.set(key, next);
    return next;
  }
}

// ------------------------------------------------------------
// Data the bundle reads, built from the character and the saved state
// ------------------------------------------------------------

function deviceIdentity(char: CharacterData, state: PhoneState | null) {
  const meta = activePhone(char)?.metadata ?? {};
  const imei = state?.imei ?? (typeof meta.imei === 'string' ? meta.imei : `nightos-${char.citizenId}`);
  const number = state?.phoneNumber ?? meta.phoneNumber ?? char.phone ?? '';
  const label = typeof meta.label === 'string' ? meta.label : `${char.name}'s Phone`;
  return { imei, digits: String(number).replace(/\D/g, ''), label };
}

function buildBootstrap(char: CharacterData, state: PhoneState | null) {
  const { imei, digits, label } = deviceIdentity(char, state);
  const [first = '', ...rest] = char.name.split(' ');
  return {
    token: `nightos-${char.citizenId}-${imei}`,
    lang: 'en',
    phoneNumberFormat: digits
      ? { length: digits.length, groups: digits.length > 3 ? [3, digits.length - 3] : [digits.length] }
      : undefined,
    player: { firstName: char.firstName ?? first, lastName: char.lastName ?? rest.join(' ') },
    device: {
      imei,
      name: label,
      sim: { id: `sim-${imei}`, number: digits, removable: false, registered: true, type: 'registered' },
      data: {
        apps: { payload: DEFAULT_PHONE_APPS, revision: 0 },
        settings: { payload: DEFAULT_PHONE_SETTINGS, revision: 0 },
        ...state?.namespaces,
      },
    },
    account: null,
    notes: state?.notes ?? [],
    memos: [],
    security: state?.security ?? DEFAULT_SECURITY,
  };
}

function toPhoneContact(c: StoredContact) {
  return {
    id: c.id,
    name: c.name,
    phone_number: c.number.replace(/\D/g, ''),
    favorite: c.favorite,
    organization: c.organization ?? '',
    email: c.email ?? '',
    notes: c.notes ?? '',
    avatar_media_id: null,
    avatar_url: null,
    readonly: false,
  };
}

// ------------------------------------------------------------
// The game, as ER:LC reports it (/api/erlc/*)
// ------------------------------------------------------------

async function erlcRead(path: string): Promise<Record<string, any> | null> {
  try {
    const res = await fetch(`/api/erlc/${path}`, { headers: { 'x-nightos-client': 'desktop' } });
    const body = await res.json().catch(() => null);
    return res.ok && body?.success ? body : null;
  } catch {
    return null;
  }
}

const plain = (value: unknown) => String(value ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

/** A car's name apart from its model year, which ER:LC puts first and our role cars last. */
function carName(value: unknown): { name: string; year: string } {
  const words = String(value ?? '').trim().split(/\s+/);
  const year = (w: string | undefined) => /^(19|20)\d\d$/.test(w ?? '');
  const found = year(words[0]) ? words.shift()! : year(words.at(-1)) ? words.pop()! : '';
  return { name: plain(words.join('')), year: found };
}

/** Which of the character's cars are in the game now, by plate, else by name and year. */
function spawnedIds(vehicles: OwnedVehicle[], spawned: { name?: string; plate?: string }[]): Set<string> {
  const ids = new Set<string>();
  const unmatched = spawned.filter((car) => {
    const owned = vehicles.find((v) => !ids.has(v.id) && plain(car.plate) !== '' && plain(v.plate) === plain(car.plate));
    if (owned) ids.add(owned.id);
    return !owned;
  });
  for (const car of unmatched) {
    const game = carName(car.name);
    if (!game.name) continue;
    const named = vehicles
      .filter((v) => !ids.has(v.id))
      .flatMap((v) => [carName(v.label), carName(v.model)].map((own) => ({ id: v.id, ...own })))
      .filter((own) => own.name === game.name && (!own.year || !game.year || own.year === game.year));
    // The same year beats a car saved without one.
    const owned = named.find((own) => own.year === game.year) ?? named[0];
    if (owned) ids.add(owned.id);
  }
  return ids;
}

/** `spawned` is null when the game can't be read: the stored state is shown. */
function getGarageOverview(vehicles: OwnedVehicle[], spawned: { name?: string; plate?: string }[] | null) {
  const out = spawned && spawnedIds(vehicles, spawned);
  return {
    // ER:LC cannot spawn a car for a player, so there is no valet.
    valet: {
      enabled: false,
      price: 0,
      account: 'bank',
      vehicleTypes: { car: false, bike: false, boat: false, helicopter: false, plane: false },
    },
    vehicles: (vehicles || []).map((v) => ({
      id: v.id,
      plate: v.plate,
      model: v.model,
      name: v.label,
      nickname: v.label,
      kind:
        v.category === 'bike' || v.category === 'motorcycles'
          ? 'bike'
          : v.category === 'boat'
            ? 'boat'
            : v.category === 'helicopter' || v.category === 'plane'
              ? 'helicopter'
              : 'car',
      status:
        v.state === 'impounded' ? 'impounded' : (out ? out.has(v.id) : v.state !== 'stored') ? 'out' : 'garaged',
      location: v.garage || 'Night Town Central Garage',
      // Nothing in the game changes the stored fuel. The phone shows null as "Not available".
      fuel: null,
      engine: Math.min(100, Math.round((v.engine || 1000) / 10)),
      body: Math.min(100, Math.round((v.body || 1000) / 10)),
    })),
  };
}

/** Balances and the fines paid from the bank; no other history exists yet. */
function getBankingOverview(char: CharacterData) {
  return {
    playerName: char.name,
    playerId: char.citizenId,
    bank: char.bank,
    cash: char.cash,
    currency: '$',
    transactions: (char.fines || [])
      .filter((f) => f.paid)
      .map((f) => ({
        id: `fine-${f.id}`,
        kind: 'withdrawal',
        amount: f.amount,
        createdAt: f.paidAt ?? f.issuedAt,
        label: `Fine: ${f.reason}`,
      })),
  };
}

function toInvoice(f: CharacterFine) {
  const department = f.department || 'Police Department';
  return {
    id: f.id,
    invoiceNumber: f.id,
    paymentReference: f.id,
    title: f.reason,
    reason: f.reason,
    description: '',
    amount: f.amount,
    currency: '$',
    issuer: department,
    issuerLabel: f.officerName ? `${f.officerName} · ${department}` : department,
    issuedAt: f.issuedAt,
    dueAt: null,
    isOverdue: false,
    isUnread: false,
    status: f.paid ? 'paid' : 'open',
    paidAt: f.paidAt ?? null,
    canPay: !f.paid,
    canDispute: false,
  };
}

function getBillingOverview(fines: CharacterFine[]) {
  const open = fines.filter((f) => !f.paid);
  return {
    currency: '$',
    unreadCount: 0,
    openCount: open.length,
    openTotal: open.reduce((sum, f) => sum + f.amount, 0),
    overdueCount: 0,
    urgentInvoices: open.slice(0, 3).map(toInvoice),
    supportsSent: false,
  };
}

function listInvoices(fines: CharacterFine[], data: NuiData) {
  if (data.direction === 'sent') return { invoices: [], hasMore: false, nextOffset: 0 };
  const search = typeof data.search === 'string' ? data.search.trim().toLowerCase() : '';
  const matching = fines
    .filter((f) => (data.filter === 'paid' ? f.paid : data.filter === 'open' ? !f.paid : data.filter !== 'overdue'))
    .filter((f) => !search || f.reason.toLowerCase().includes(search) || f.id.toLowerCase().includes(search));
  const offset = Number.isInteger(data.offset) && data.offset > 0 ? data.offset : 0;
  const page = matching.slice(offset, offset + BILLING_PAGE_SIZE);
  return {
    invoices: page.map(toInvoice),
    hasMore: offset + page.length < matching.length,
    nextOffset: offset + page.length,
  };
}

// ------------------------------------------------------------
// NUI_CALL router
// ------------------------------------------------------------

interface PhoneHost {
  mailIds: MailIds;
  socialNames: SocialNames;
  character: () => CharacterData;
  callbacks: () => PhoneCallbacks;
  session: () => PhoneSession | null;
  /** Reloads the saved state and re-hydrates the phone with it. */
  resync: () => void;
  push: (type: string, data?: unknown) => void;
  /** Takes a photo of the game; null when it can't (no game window). */
  capture: () => Promise<Blob | null>;
  /** Uploads and recordings the app has started. */
  uploads: Map<string, PendingUpload>;
  /** Message id → the media id of its attachment. */
  messageMedia: Map<string, string>;
  /** The app asked for its saved state: it is running. */
  booted: () => void;
}

type Handler = (data: NuiData, host: PhoneHost) => Promise<NuiResult> | NuiResult;

async function withState(host: PhoneHost, run: (session: PhoneSession, state: PhoneState) => Promise<NuiResult>) {
  const session = host.session();
  const state = await session?.ready();
  if (!session || !state) return fail('unavailable');
  return run(session, state);
}

const contactsReply = (state: PhoneState) => ok(state.contacts.map(toPhoneContact));

async function writeContact(host: PhoneHost, path: string, method: string, payload?: unknown) {
  return withState(host, async (session, state) => {
    const r = await session.api(path, method, payload);
    if (!r.ok) return apiError(r);
    state.contacts = Array.isArray(r.body.contacts) ? r.body.contacts : state.contacts;
    return contactsReply(state);
  });
}

async function writeNote(host: PhoneHost, path: string, method: string, payload?: unknown) {
  return withState(host, async (session, state) => {
    const r = await session.api(path, method, payload);
    if (!r.ok) return apiError(r);
    state.notes = Array.isArray(r.body.notes) ? r.body.notes : state.notes;
    return ok(state.notes);
  });
}

async function securityCall(host: PhoneHost, path: string, payload: unknown) {
  return withState(host, async (session, state) => {
    const r = await session.api(path, 'POST', payload);
    if (r.status === 423) return { success: false, error: 'passcode_locked', data: { retryAfter: r.body.retryAfter } };
    if (r.status === 429) return fail('rate_limited');
    if (!r.ok) return apiError(r);
    if (r.body.valid === false) return fail('incorrect_passcode');
    if (r.body.security) state.security = r.body.security;
    if (state.locked) {
      // The right code on a taken phone: the server now hands over its data.
      await session.load();
      host.resync();
    }
    return ok({ security: state.security });
  });
}

async function moneyReply(pending: Promise<MoneyCallbackResult> | undefined, onSuccess: () => unknown) {
  if (!pending) return fail('not_supported');
  const res = await pending.catch(() => ({ success: false, error: 'request_failed' }));
  return res.success ? ok(onSuccess()) : fail(res.error || 'request_failed');
}

interface PendingUpload {
  kind: 'photo' | 'voice';
  correlationId: string;
  /** What the server stores beside the file. */
  params: Record<string, string>;
  media?: Media;
  error?: string;
}

const mediaPhone = (session: PhoneSession): MediaPhone => ({ citizenId: session.citizenId, deviceId: session.device });

/** The app hands over the file it recorded; a photo is taken from the game instead. */
async function receiveUpload(host: PhoneHost, token: string, file: Blob): Promise<{ id: string; url: string } | { error: string }> {
  const pending = host.uploads.get(token);
  const session = host.session();
  if (!pending || !session) return { error: 'upload_failed' };
  const blob = pending.kind === 'photo' ? await host.capture() : file;
  const { media, error } = blob ? await uploadMedia(mediaPhone(session), blob, pending.params) : { media: undefined, error: 'capture_failed' };
  if (!media) {
    pending.error = error;
    return { error: error ?? 'upload_failed' };
  }
  pending.media = media;
  return { id: media.mediaId, url: await mediaUrl(mediaPhone(session), media.mediaId) };
}

/** Tells the app how an upload ended. */
async function finishUpload(host: PhoneHost, requestId: unknown, error?: string): Promise<NuiResult> {
  const pending = host.uploads.get(String(requestId));
  const session = host.session();
  if (!pending || !session) return ok();
  host.uploads.delete(String(requestId));
  const { correlationId, media, kind } = pending;
  const type = kind === 'photo' ? 'media:uploadResult' : 'memos:uploadResult';
  if (error || !media) {
    host.push(type, { correlationId, success: false, error: pending.error ?? error ?? 'upload_failed' });
    return ok();
  }
  const url = await mediaUrl(mediaPhone(session), media.mediaId);
  host.push(
    type,
    kind === 'photo'
      ? { correlationId, success: true, media: toAppPhoto(media, url) }
      : { correlationId, success: true, memo: toAppMemo(media, url) }
  );
  return ok();
}

async function listMedia(session: PhoneSession, kind: 'photo' | 'voice') {
  const r = await session.api(`media?kind=${kind}`);
  return { r, list: (Array.isArray(r.body.media) ? r.body.media : []) as Media[] };
}

const mediaPath = (id: unknown) => `media/${encodeURIComponent(String(id ?? ''))}`;

/** Server refusals that the phone app has its own words for. */
const DIAL_ERRORS: Record<string, string> = { own_number: 'self_call', number_not_found: 'recipient_not_found' };

async function callAction(action: 'answer' | 'decline' | 'hangup', data: NuiData): Promise<NuiResult> {
  const id = typeof data.id === 'string' ? data.id : '';
  const r = await callCenter.act(action, id);
  return r.success ? ok(r.call ? toAppCall(r.call) : undefined) : fail(r.error ?? 'request_failed');
}

/** The conversation with `number` on this phone, or undefined when there is none yet. */
async function conversations(session: PhoneSession): Promise<{ r: ApiResult; list: Conversation[] }> {
  const r = await session.api('messages');
  return { r, list: Array.isArray(r.body.conversations) ? r.body.conversations : [] };
}

/** 911 is a report to dispatch, not a call: nobody picks up. A locked phone may send it. */
const report911 = (host: PhoneHost) => {
  const send = (service?: 'police' | 'medical') =>
    withState(host, async (session) => {
      const r = await session.api('911', 'POST', service ? { service } : {});
      const { onEmergency } = host.callbacks();
      if (!r.ok) {
        const error = r.status === 429 ? 'too_many_calls' : String(r.body.error || 'request_failed');
        onEmergency?.(error);
        return fail(error);
      }
      onEmergency?.();
      return ok({ id: String(r.body.callId ?? '911'), state: 'completed', direction: 'outgoing', otherNumber: '911', startedAt: Date.now() });
    });
  const { onPickEmergency } = host.callbacks();
  if (!onPickEmergency) return send();
  // The app stops waiting after 500 ms, so it gets its answer now and the report follows the choice.
  onPickEmergency((service) => void send(service));
  return ok({ id: '911', state: 'completed', direction: 'outgoing', otherNumber: '911', startedAt: Date.now() });
};

/**
 * A message for the app's thread. Its bubble draws a picture only from an
 * address, and it asks for a voice note by the message's id.
 */
async function threadMessage(host: PhoneHost, session: PhoneSession, m: Record<string, unknown>, own: string, other: string) {
  const message = toAppMessage(m, own, other);
  const mediaId = message.media_asset_id;
  if (!mediaId) return message;
  host.messageMedia.set(message.id, mediaId);
  if (message.message_type !== 'image') return message;
  return { ...message, media_asset_id: (await mediaUrl(mediaPhone(session), mediaId)) || null };
}

/** One call to a phone app's route, answered in the app's shape. */
const appCall = (host: PhoneHost, path: string, method: string, payload: unknown, reply: (body: ApiResult['body'], session: PhoneSession) => unknown) =>
  withState(host, async (session) => {
    const r = await session.api(path, method, payload);
    return r.ok ? ok(await reply(r.body, session)) : apiError(r);
  });

const rows = (value: unknown): Row[] => (Array.isArray(value) ? value : []);
const id = (value: unknown) => encodeURIComponent(String(value ?? ''));
const query = (params: Record<string, unknown>) =>
  new URLSearchParams(
    Object.entries(params)
      .filter(([, v]) => v !== null && v !== undefined && v !== '')
      .map(([k, v]) => [k, String(v)])
  ).toString();

const article = (host: PhoneHost, path: string, method = 'GET', payload?: unknown) =>
  appCall(host, path, method, payload, (body, session) =>
    body.article ? toAppArticle(mediaPhone(session), body.article as Record<string, unknown>) : null
  );
const articles = (host: PhoneHost, path: string) =>
  appCall(host, path, 'GET', undefined, async (body, session) => ({
    hasMore: Boolean(body.hasMore),
    items: await Promise.all(rows(body.items).map((a) => toAppArticle(mediaPhone(session), a))),
  }));
const alert = (host: PhoneHost, path: string, payload: unknown) =>
  appCall(host, path, 'POST', payload, (body) => ({ alert: body.alert }));

/** Map, calendar, Weazel News and CityWarn. */
const APP_HANDLERS: Record<string, Handler> = {
  'map:markers': (_data, host) => appCall(host, 'map/markers', 'GET', undefined, (b) => rows(b.markers)),
  'map:create-marker': (data, host) =>
    appCall(host, 'map/markers', 'POST', { label: data.label, color: data.color, coords: data.coords }, (b) => b.marker),
  'map:delete-marker': (data, host) => appCall(host, `map/markers/${id(data.id)}`, 'DELETE', undefined, () => null),
  'map:getPlayerCoords': (_data, host) => appCall(host, 'map/position', 'GET', undefined, (b) => ({ coords: b.coords })),

  'calendar:list': (data, host) =>
    appCall(host, `calendar?${query({ startsAt: data.startsAt, endsAt: data.endsAt })}`, 'GET', undefined, (b) =>
      rows(b.events).map(toAppEvent)
    ),
  'calendar:create': (data, host) => appCall(host, 'calendar', 'POST', data, (b) => b.event),
  'calendar:update': (data, host) => appCall(host, `calendar/${id(data.id)}`, 'PUT', data, (b) => b.event),
  'calendar:delete': (data, host) => appCall(host, `calendar/${id(data.id)}`, 'DELETE', undefined, () => null),

  'weazel-news:context': (_data, host) => appCall(host, 'news/context', 'GET', undefined, (b) => b.context),
  'weazel-news:list': (data, host) =>
    articles(host, `news?${query({ category: data.category, offset: data.offset, search: data.search })}`),
  'weazel-news:manage-list': (data, host) =>
    articles(host, `news/manage?${query({ status: data.status, offset: data.offset, search: data.search })}`),
  'weazel-news:get': (data, host) => article(host, `news/${id(data.id)}${data.manage ? '?manage=1' : ''}`),
  'weazel-news:create': (data, host) => article(host, 'news', 'POST', data),
  'weazel-news:update': (data, host) => article(host, `news/${id(data.id)}`, 'PUT', data),
  'weazel-news:delete': (data, host) =>
    appCall(host, `news/${id(data.id)}`, 'DELETE', { revision: data.revision }, () => null),

  'citywarn:bootstrap': (_data, host) =>
    appCall(host, 'alerts', 'GET', undefined, (b) => ({
      active: rows(b.active),
      archive: rows(b.archive),
      context: b.context,
      onlinePlayers: b.onlinePlayers,
    })),
  'citywarn:publish': (data, host) => alert(host, 'alerts', data),
  'citywarn:update': (data, host) =>
    alert(host, `alerts/${id(data.id)}/updates`, { message: data.message, revision: data.revision }),
  'citywarn:resolve': (data, host) =>
    alert(host, `alerts/${id(data.id)}/resolve`, { message: data.message, revision: data.revision }),
};

/** Companies: the directory, service requests and the job's side of them. */
const companyOf = async (session: PhoneSession, companyId: unknown) => {
  const r = await session.api(`companies/${id(companyId)}`);
  return r.ok ? (r.body.company as Row) : undefined;
};

async function appRequest(session: PhoneSession, request: Row, company?: Row) {
  const phone = mediaPhone(session);
  const images = await Promise.all(
    rows(request.images).map(async ({ mediaId }) => ({ id: String(mediaId), url: (await mediaUrl(phone, String(mediaId))) ?? '' }))
  );
  return toAppRequest(request, images.filter((i) => i.url), company);
}

/** One request after reading or changing it. */
const companyRequest = (host: PhoneHost, path: string, method = 'GET', payload?: unknown) =>
  withState(host, async (session) => {
    const r = await session.api(`companies${path}`, method, payload);
    if (!r.ok) return apiError(r);
    const request = r.body.request as Row;
    return ok({ request: await appRequest(session, request, await companyOf(session, request.companyId)) });
  });

const requestList = (host: PhoneHost, path: string) =>
  appCall(host, `companies${path}`, 'GET', undefined, async (b, session) => ({
    nextCursor: null,
    requests: await Promise.all(rows(b.requests).map((r) => appRequest(session, r))),
  }));

const saveCompany = (host: PhoneHost, change: Record<string, unknown>) =>
  withState(host, async (session) => {
    const context = await session.api('companies/work');
    const companyId = (context.body.context as Row | undefined)?.companyId;
    if (!companyId) return fail('not_authorized');
    const r = await session.api(`companies/${id(companyId)}`, 'PUT', change);
    return r.ok ? ok({ company: toAppCompany(r.body.company as Row) }) : apiError(r);
  });

const act = (host: PhoneHost, data: Row, action: string, extra: Record<string, unknown> = {}) =>
  companyRequest(host, `/requests/${id(data.requestId)}/${action}`, 'POST', { revision: data.revision, ...extra });

const callNumber = (host: PhoneHost, number: unknown) =>
  Promise.resolve(NUI_HANDLERS['calls:dial']({ phoneNumber: String(number ?? '') }, host));

const COMPANY_HANDLERS: Record<string, Handler> = {
  'companies:list': (data, host) => appCall(host, 'companies', 'GET', undefined, (b) => companyDirectory(rows(b.companies), data)),
  'companies:get': (data, host) =>
    appCall(host, `companies/${id(data.companyId)}`, 'GET', undefined, (b) => ({ company: toAppCompany(b.company as Row) })),
  'companies:my-requests': (data, host) => requestList(host, `/requests?list=${data.list === 'closed' ? 'closed' : 'open'}`),
  'companies:get-request': (data, host) => companyRequest(host, `/requests/${id(data.requestId)}`),
  'companies:create-request': (data, host) => companyRequest(host, '/requests', 'POST', data),
  'companies:cancel-request': (data, host) => act(host, data, 'cancel'),
  'companies:claim-request': (data, host) => act(host, data, 'claim'),
  'companies:assign-request': (data, host) => act(host, data, 'assign', { memberId: data.memberId }),
  'companies:update-request-status': (data, host) => act(host, data, 'status', { status: data.status }),
  'companies:send-message': (data, host) => act(host, data, 'message', { body: data.body }),
  'companies:work-context': (_data, host) =>
    withState(host, async (session) => {
      const r = await session.api('companies/work');
      if (!r.ok) return apiError(r);
      const context = r.body.context as Row;
      if (!context.authorized) return ok({ context: { authorized: false, unreadCount: 0, ownRequests: [], recentRequests: [] } });
      const [company, ...lists] = await Promise.all([
        companyOf(session, context.companyId),
        ...['open', 'closed', 'mine'].map((filter) => session.api(`companies/work/queue?filter=${filter}`)),
      ]);
      if (!company) return fail('request_failed');
      const [open, closed, mine] = (lists as ApiResult[]).map((list) => rows(list.body.requests));
      return ok({ context: toAppWork(context, company as Row, open, closed, mine) });
    }),
  'companies:work-queue': (data, host) => requestList(host, `/work/queue?${query({ filter: data.filter })}`),
  'companies:list-members': (_data, host) =>
    appCall(host, 'companies/work/members', 'GET', undefined, (b) => ({
      members: rows(b.members).map((m) => ({ id: m.id, name: m.name, online: Boolean(m.onDuty), role: '' })),
    })),
  'companies:update-availability': (data, host) => saveCompany(host, { availability: data.availability }),
  'companies:update-profile': (data, host) =>
    saveCompany(host, {
      number: data.number,
      description: data.description,
      locationLabel: data.locationLabel,
      address: data.address,
    }),
  'companies:update-hours': (data, host) => saveCompany(host, { hours: data.hours }),
  'companies:update-services': (data, host) =>
    saveCompany(host, { services: rows(data.services).map((s) => ({ ...s, price: s.priceText ?? '' })) }),
  'companies:publish-announcement': (data, host) => saveCompany(host, { announcement: data.body }),
  'companies:call-customer': (data, host) =>
    withState(host, async (session) => {
      const r = await session.api(`companies/requests/${id(data.requestId)}/number`);
      return r.ok ? callNumber(host, r.body.number) : apiError(r);
    }),
  'companies:dial-service-line': (data, host) => callNumber(host, data.phoneNumber),
};

/** CrewLink. The app keeps which group it shows; the server is told on each read. */
const crewGroup = new WeakMap<PhoneSession, string>();

const crew = (host: PhoneHost, path: string, method = 'GET', payload?: unknown) =>
  appCall(host, `crew${path}`, method, payload, () => ({}));

/** Leaving or deleting also stops the live updates for that group. */
const leaveCrew = (host: PhoneHost, path: string, method: string) =>
  appCall(host, `crew${path}`, method, undefined, (_body, session) => {
    crewGroup.delete(session);
    return {};
  });

/** A change inside the group on screen. */
const inCrew = (host: PhoneHost, path: (group: string) => string, method: string, payload?: unknown) =>
  withState(host, async (session) => {
    const group = crewGroup.get(session);
    if (!group) return fail('group_not_found');
    const r = await session.api(`crew/groups/${id(group)}${path(group)}`, method, payload);
    return r.ok ? ok({}) : apiError(r);
  });

const saveCrewProfile = (host: PhoneHost, data: Row) =>
  appCall(host, 'crew/profile', 'PUT', { displayName: data.username, avatarMediaId: data.avatarMediaId || null }, () => ({}));

const CREW_HANDLERS: Record<string, Handler> = {
  'crewlink:bootstrap': (_data, host) =>
    withState(host, async (session) => {
      const r = await session.api(`crew?${query({ groupId: crewGroup.get(session) })}`);
      if (!r.ok) return apiError(r);
      const state = await toCrewState(mediaPhone(session), r.body as Row);
      // Forget a group that has been left, or the app keeps asking for it.
      const active = (r.body.activeGroup as Row | null)?.id;
      if (active) crewGroup.set(session, String(active));
      else crewGroup.delete(session);
      return ok(state);
    }),
  'crewlink:register': (data, host) => saveCrewProfile(host, data),
  'crewlink:update-profile': async (data, host) => {
    const saved = await saveCrewProfile(host, data);
    return saved.success ? crew(host, '/sharing', 'PUT', { sharing: data.mapVisible !== false }) : saved;
  },
  'crewlink:create-group': (data, host) =>
    appCall(host, 'crew/groups', 'POST', { name: data.name }, (b, session) => {
      crewGroup.set(session, String(b.groupId));
      return {};
    }),
  'crewlink:join-code': (data, host) =>
    appCall(host, 'crew/join', 'POST', { code: data.code }, (b, session) => {
      crewGroup.set(session, String(b.groupId));
      return {};
    }),
  'crewlink:set-active': (data, host) =>
    withState(host, async (session) => {
      crewGroup.set(session, String(data.groupId));
      return ok({});
    }),
  'crewlink:respond-invite': (data, host) =>
    crew(host, `/groups/${id(data.invitationId)}/answer`, 'POST', { accepted: data.accepted === true }),
  'crewlink:update-group': (data, host) => crew(host, `/groups/${id(data.groupId)}`, 'PUT', { name: data.name }),
  'crewlink:delete-group': (data, host) => leaveCrew(host, `/groups/${id(data.groupId)}`, 'DELETE'),
  'crewlink:leave': (data, host) => leaveCrew(host, `/groups/${id(data.groupId)}/leave`, 'POST'),
  'crewlink:rotate-code': (data, host) => crew(host, `/groups/${id(data.groupId)}/code`, 'POST'),
  'crewlink:update-member': (data, host) =>
    crew(host, `/groups/${id(data.groupId)}/members/${id(data.profileId)}`, 'PUT', { role: data.role }),
  'crewlink:remove-member': (data, host) => crew(host, `/groups/${id(data.groupId)}/members/${id(data.profileId)}`, 'DELETE'),
  'crewlink:transfer-owner': (data, host) => crew(host, `/groups/${id(data.groupId)}/owner`, 'POST', { citizenId: data.profileId }),
  'crewlink:nearby': (_data, host) =>
    appCall(host, 'crew/nearby', 'GET', undefined, (b) =>
      rows(b.players).map((p) => ({ source: p.citizenId, username: String(p.name ?? ''), distance: p.distance }))
    ),
  'crewlink:invite-nearby': (data, host) => inCrew(host, () => '/invites', 'POST', { citizenId: data.targetSource }),
  'crewlink:create-ping': (data, host) =>
    inCrew(host, () => '/pings', 'POST', { type: data.type, label: data.label, coords: data.coords, useCurrent: data.useCurrent }),
  'crewlink:remove-ping': (data, host) => inCrew(host, () => `/pings/${id(data.pingId)}`, 'DELETE'),
  'crewlink:live': (_data, host) =>
    withState(host, async (session) => {
      const group = crewGroup.get(session);
      if (!group) return fail('group_not_found');
      const r = await session.api(`crew/groups/${id(group)}/live`);
      if (!r.ok) return apiError(r);
      const members = rows(r.body.members);
      return ok({ members: await toCrewMembers(mediaPhone(session), members), pings: toCrewPings(r.body.pings, members) });
    }),
};

/** LocalPages. */
const onePost = (host: PhoneHost, path: string, method = 'GET', payload?: unknown) =>
  appCall(host, path, method, payload, (b, session) => (b.post ? toAppPost(mediaPhone(session), b.post as Row) : null));

const postList = (host: PhoneHost, path: string) =>
  appCall(host, path, 'GET', undefined, async (b, session) => ({
    items: await Promise.all(rows(b.items).map((post) => toAppPost(mediaPhone(session), post))),
  }));

const pageProfile = (host: PhoneHost, method = 'GET', payload?: unknown) =>
  appCall(host, 'pages/profile', method, payload, async (b, session) => {
    const own = await session.api('pages/own');
    return toAppPageProfile(mediaPhone(session), (b.profile ?? {}) as Row, rows(own.body.items).length);
  });

const PAGES_HANDLERS: Record<string, Handler> = {
  'pages:list': (data, host) =>
    data.saved
      ? Promise.resolve(ok({ items: [] }))
      : postList(host, `pages?${query({ category: data.category === 'all' ? '' : data.category, search: data.search })}`),
  'pages:list-own': (_data, host) => postList(host, 'pages/own'),
  'pages:get': (data, host) => onePost(host, `pages/${id(data.id)}`),
  'pages:create': (data, host) =>
    onePost(host, 'pages', 'POST', {
      title: data.title,
      body: data.body,
      category: data.category,
      imageMediaIds: rows(data.images).map((i) => i.id),
    }),
  'pages:share-citymarkt': (data, host) => onePost(host, 'pages/share-listing', 'POST', { listingId: data.listingId }),
  'pages:react': (data, host) =>
    appCall(host, `pages/${id(data.id)}/like`, 'PUT', { active: data.active === true }, () => ({})),
  'pages:delete': (data, host) => appCall(host, `pages/${id(data.id)}`, 'DELETE', undefined, () => ({})),
  'pages:profile': (_data, host) => pageProfile(host),
  'pages:profile-save': (data, host) =>
    pageProfile(host, 'PUT', { displayName: data.handle, bio: data.bio, avatarMediaId: data.avatarMediaId || null }),
};

/** CityMarkt. */
const oneListing = (host: PhoneHost, path: string, method = 'GET', payload?: unknown) =>
  appCall(host, path, method, payload, (b, session) => (b.listing ? toAppListing(mediaPhone(session), b.listing as Row) : null));

const listingList = (host: PhoneHost, path: string) =>
  appCall(host, path, 'GET', undefined, async (b, session) => ({
    items: await Promise.all(rows(b.items).map((item) => toAppListing(mediaPhone(session), item))),
  }));

const listingPayload = (data: Row) => ({
  title: data.title,
  description: data.description,
  category: data.category,
  condition: data.condition,
  district: data.district,
  priceType: data.priceType,
  price: data.price,
  showPhone: data.showPhone,
  imageMediaIds: rows(data.images).map((i) => i.id),
});

const marketProfile = (host: PhoneHost, method = 'GET', payload?: unknown) =>
  appCall(host, 'market/profile', method, payload, (b, session) => toAppMarketProfile(mediaPhone(session), (b.profile ?? {}) as Row));

const MARKET_HANDLERS: Record<string, Handler> = {
  'marketplace:list': (data, host) =>
    data.favorites
      ? Promise.resolve(ok({ items: [] }))
      : listingList(
          host,
          `market?${query({
            category: data.category === 'all' ? '' : data.category,
            district: data.district === 'all' ? '' : data.district,
            search: data.search,
            sort: data.sort,
          })}`
        ),
  'marketplace:list-own': (_data, host) => listingList(host, 'market/own'),
  'marketplace:counts': (_data, host) =>
    appCall(host, 'market/own', 'GET', undefined, (b) => ({ active: rows(b.items).length, unread: 0 })),
  'marketplace:get': (data, host) => oneListing(host, `market/${id(data.id)}`),
  'marketplace:create': (data, host) => oneListing(host, 'market', 'POST', listingPayload(data)),
  'marketplace:update': (data, host) => oneListing(host, `market/${id(data.id)}`, 'PUT', listingPayload(data)),
  // Removing is the only change of state an advert has.
  'marketplace:set-status': (data, host) =>
    data.status === 'removed'
      ? appCall(host, `market/${id(data.id)}`, 'DELETE', undefined, () => ({}))
      : Promise.resolve(fail('request_failed')),
  'marketplace:profile': (_data, host) => marketProfile(host),
  'marketplace:profile-save': (data, host) =>
    marketProfile(host, 'PUT', { displayName: data.displayName, bio: data.bio, avatarMediaId: data.avatarMediaId || null }),
  // A plain text message to the seller's number.
  'marketplace:send-message': (data, host) =>
    withState(host, async (session) => {
      const found = await session.api(`market/${id(data.listingId)}`);
      const number = (found.body.listing as Row | undefined)?.number;
      if (!found.ok || !number) return apiError(found);
      const r = await session.api('messages', 'POST', { number, text: String(data.body ?? '').trim() });
      return r.ok ? ok({}) : messageError(r);
    }),
  'marketplace:report': (data, host) =>
    appCall(
      host,
      'reports',
      'POST',
      { app: 'citymarkt', targetType: 'listing', targetId: data.id, reason: data.reason, details: data.details },
      () => ({})
    ),
};

/** Mail. Signing in belongs to the app, not to the Night Cloud account. */
const APP_ERRORS: Record<string, string> = {
  wrong_credentials: 'invalid_credentials',
  username_taken: 'email_taken',
  account_exists: 'email_taken',
  account_locked: 'rate_limited',
  account_not_found: 'recipient_not_found',
  app_login_required: 'not_authenticated',
};

/** Like appCall, with the names the app has for the server's refusals. */
const mailCall = (host: PhoneHost, path: string, method: string, payload: unknown, reply: (body: ApiResult['body']) => unknown) =>
  withState(host, async (session) => {
    const r = await session.api(path, method, payload);
    if (r.ok) return ok(reply(r.body));
    return fail(APP_ERRORS[String(r.body.error)] ?? String(r.body.error ?? 'request_failed'));
  });

const mailSession = (body: ApiResult['body']) => ({ email: mailAddress((body.account as Row | null)?.username) });

const mailSignIn = (host: PhoneHost, action: 'login' | 'register', data: Row) =>
  mailCall(
    host,
    `apps/mail/${action}`,
    'POST',
    { username: mailUsername(data.email), password: data.password, displayName: mailUsername(data.email) },
    mailSession
  );

const mailList = (host: PhoneHost, folder: unknown, offset = 0) =>
  `mail?${query({ folder: host.mailIds.str(folder), offset })}`;

const mailDraft = (host: PhoneHost, data: Row) => ({
  id: data.id ? host.mailIds.str(data.id) : (data.draftId ? host.mailIds.str(data.draftId) : undefined),
  to: rows(data.recipients).map(mailUsername),
  subject: data.subject,
  body: data.body,
});

const mailOne = (host: PhoneHost, data: Row) =>
  mailCall(host, `mail/messages/${id(host.mailIds.str(data.id))}`, 'GET', undefined, (b) => toAppMail(host.mailIds, b.message as Row));

const mailMove = (host: PhoneHost, ids: unknown[], change: Row) =>
  mailCall(host, 'mail/move', 'POST', { ids: ids.map((n) => host.mailIds.str(n)), ...change }, () => ({}));

const mailErase = (host: PhoneHost, ids: unknown[]) =>
  mailCall(host, 'mail/delete', 'POST', { ids: ids.map((n) => host.mailIds.str(n)) }, () => ({}));

const MAIL_HANDLERS: Record<string, Handler> = {
  'mail:session': (_data, host) => mailCall(host, 'apps/mail/session', 'GET', undefined, mailSession),
  'mail:login': (data, host) => mailSignIn(host, 'login', data),
  'mail:register': (data, host) => mailSignIn(host, 'register', data),
  'mail:logout': (_data, host) => mailCall(host, 'apps/mail/logout', 'POST', {}, () => ({})),
  'mail:list': (data, host) =>
    withState(host, async (session) => {
      const [r, me] = await Promise.all([
        session.api(mailList(host, data.folder, Number(data.offset) || 0)),
        session.api('apps/mail/session'),
      ]);
      if (!r.ok) return fail(APP_ERRORS[String(r.body.error)] ?? 'request_failed');
      const own = mailSession(me.body).email;
      const items = rows(r.body.messages)
        .map((m) => toAppMail(host.mailIds, m))
        .filter((m) => matchesMail(m, own, data.search, (data.filters ?? {}) as Row));
      return ok({ items, hasMore: Boolean(r.body.hasMore) });
    }),
  // The app shows unread numbers per folder.
  'mail:counts': (_data, host) =>
    mailCall(host, mailList(host, 'inbox'), 'GET', undefined, (b) => ({ inbox: 0, sent: 0, drafts: 0, trash: 0, ...(b.unread as Row) })),
  'mail:mailboxes': (_data, host) =>
    mailCall(host, mailList(host, 'inbox'), 'GET', undefined, (b) => ({
      mailboxes: rows(b.mailboxes).map((box) => ({ id: host.mailIds.num(box.id), name: box.name })),
    })),
  'mail:create-mailbox': (data, host) => mailCall(host, 'mail/mailboxes', 'POST', { name: data.name }, () => ({})),
  'mail:delete-mailbox': (data, host) =>
    mailCall(host, `mail/mailboxes/${id(host.mailIds.str(data.id))}`, 'DELETE', undefined, () => ({})),
  'mail:get': (data, host) => mailOne(host, data),
  'mail:get-draft': (data, host) => mailOne(host, data),
  'mail:save-draft': (data, host) =>
    mailCall(host, 'mail/drafts', 'POST', mailDraft(host, data), (b) => ({ id: host.mailIds.num(b.id) })),
  'mail:send': (data, host) => mailCall(host, 'mail/send', 'POST', mailDraft(host, { ...data, id: undefined }), () => ({})),
  'mail:move': (data, host) => mailMove(host, [data.id], { folder: data.mailboxId ? host.mailIds.str(data.mailboxId) : 'inbox' }),
  'mail:set-read': (data, host) => mailMove(host, [data.id], { read: Boolean(data.read) }),
  'mail:trash': (data, host) => mailMove(host, [data.id], { folder: 'trash' }),
  'mail:restore': (data, host) => mailMove(host, [data.id], { folder: 'inbox' }),
  'mail:delete-forever': (data, host) => mailErase(host, [data.id]),
  'mail:delete-draft': (data, host) => mailErase(host, [data.id]),
  'mail:delete-many': (data, host) =>
    data.folder === 'trash' || data.folder === 'drafts'
      ? mailErase(host, rows(data.ids))
      : mailMove(host, rows(data.ids), { folder: 'trash' }),
  'mail:empty-trash': (_data, host) => mailCall(host, 'mail/delete', 'POST', { emptyTrash: true }, () => ({})),
};

/** Picstagram. */
const SOCIAL_ERRORS: Record<string, string> = {
  wrong_credentials: 'invalid_credentials',
  account_locked: 'invalid_credentials',
  username_taken: 'handle_taken',
  account_exists: 'already_registered',
  account_not_found: 'profile_not_found',
  comments_off: 'comments_disabled',
};

/** Runs as the app's signed-in account; `work` gets a caller that throws the refusal. */
type Social = {
  call: (path: string, method?: string, payload?: unknown) => Promise<ApiResult['body']>;
  phone: MediaPhone;
  names: SocialNames;
};
class Refused extends Error {}
const social = (host: PhoneHost, work: (s: Social) => Promise<unknown>, errors = SOCIAL_ERRORS) =>
  withState(host, async (session) => {
    const call: Social['call'] = async (path, method, payload) => {
      const r = await session.api(path, method, payload);
      if (!r.ok) throw new Refused(errors[String(r.body.error)] ?? String(r.body.error ?? 'request_failed'));
      return r.body;
    };
    try {
      return ok(await work({ call, phone: mediaPhone(session), names: host.socialNames }));
    } catch (error) {
      if (error instanceof Refused) return fail(error.message);
      throw error;
    }
  });

const PICSTAGRAM = 'picstagram';
const PAGE_STEP = 20;

const posts = (s: Social, value: unknown) => Promise.all(rows(value).map((p) => toSocialPost(s.phone, s.names, p)));
const people = (s: Social, value: unknown) => Promise.all(rows(value).map((p) => toSocialProfile(s.phone, s.names, p)));
const username = (s: Social, profileId: unknown) => s.names.get(String(profileId)) ?? '';

/** A page of posts, with the offset to ask for the next one. */
const postPage = (host: PhoneHost, path: string, cursor: unknown) =>
  social(host, async (s) => {
    const offset = Number(cursor) || 0;
    const body = await s.call(`${path}?${query({ offset })}`);
    return { items: await posts(s, body.items), nextCursor: body.hasMore ? offset + PAGE_STEP : null };
  });

/** A whole profile: the account, its counts and its posts. */
async function profilePage(s: Social, name: string, app = PICSTAGRAM) {
  const body = await s.call(`${app}/profile${name ? `/${id(name)}` : ''}`);
  const profile = {
    ...(await toSocialProfile(s.phone, s.names, body.account as Row)),
    followers: body.followers,
    following: body.following,
    post_count: body.postCount,
    is_owner: body.isMe,
    is_following: body.isFollowing,
    is_requested: body.isRequested,
  };
  return { profile, posts: { items: await posts(s, body.items) } };
}

const socialDone = (host: PhoneHost, path: string, method: string, payload?: unknown, errors = SOCIAL_ERRORS) =>
  social(
    host,
    async (s) => {
      await s.call(path, method, payload);
      return {};
    },
    errors
  );

/** The apps can fire a report or a removal twice for one tap: the second shares the first's answer. */
const sending = new Map<string, Promise<NuiResult>>();
function once(key: string, run: () => Promise<NuiResult>): Promise<NuiResult> {
  let pending = sending.get(key);
  if (!pending) {
    pending = run().finally(() => sending.delete(key));
    sending.set(key, pending);
  }
  return pending;
}

const socialPublish = (host: PhoneHost, payload: Row) =>
  social(host, async (s) => toSocialPost(s.phone, s.names, (await s.call(`${PICSTAGRAM}/posts`, 'POST', payload)).post as Row));

const react = (host: PhoneHost, postId: unknown, kind: string, active: boolean) =>
  socialDone(host, `${PICSTAGRAM}/posts/${id(postId)}/react`, 'PUT', { kind, active });

const PICSTAGRAM_HANDLERS: Record<string, Handler> = {
  'picstagram:bootstrap': (_data, host) =>
    social(host, async (s) => {
      const { account } = await s.call('apps/picstagram/session');
      if (!account) return { authenticated: false, isAdmin: false, profile: null, feed: { items: [], nextCursor: null } };
      const [own, feed, staff] = await Promise.all([
        profilePage(s, ''),
        s.call(`${PICSTAGRAM}/feed`),
        // Only staff may read the reports, so asking tells us.
        s.call('reports').then(
          () => true,
          () => false
        ),
      ]);
      return {
        authenticated: true,
        isAdmin: staff,
        profile: own.profile,
        feed: { items: await posts(s, feed.items), nextCursor: feed.hasMore ? PAGE_STEP : null },
      };
    }),
  'picstagram:login': (data, host) =>
    socialDone(host, 'apps/picstagram/login', 'POST', { username: data.handle, password: data.password }),
  'picstagram:register': (data, host) =>
    socialDone(host, 'apps/picstagram/register', 'POST', {
      username: data.handle,
      password: data.password,
      displayName: data.displayName,
    }),
  'picstagram:logout': (_data, host) => socialDone(host, 'apps/picstagram/logout', 'POST', {}),
  'picstagram:feed': (data, host) => postPage(host, `${PICSTAGRAM}/feed`, data.cursor),
  'picstagram:explore': (data, host) => postPage(host, `${PICSTAGRAM}/explore`, data.cursor),
  'picstagram:search': (data, host) =>
    social(host, async (s) => {
      const body = await s.call(`${PICSTAGRAM}/explore?${query({ search: data.search })}`);
      return { posts: await posts(s, body.items), profiles: await people(s, body.accounts) };
    }),
  'picstagram:saved': (_data, host) => postPage(host, `${PICSTAGRAM}/saved`, 0),
  'picstagram:profile': (data, host) => social(host, (s) => profilePage(s, username(s, data.profileId))),
  'picstagram:update-profile': (data, host) =>
    social(host, async (s) => {
      const { account } = await s.call('apps/picstagram/session');
      if (data.handle && data.handle !== (account as Row | null)?.username) throw new Refused('handle_locked');
      await s.call('apps/picstagram/profile', 'PUT', {
        displayName: data.displayName,
        bio: data.bio,
        private: data.private,
        avatarMediaId: data.avatarMediaId || undefined,
      });
      return (await profilePage(s, '')).profile;
    }),
  'picstagram:post': (data, host) =>
    social(host, async (s) => toSocialPost(s.phone, s.names, (await s.call(`${PICSTAGRAM}/posts/${id(data.id)}`)).post as Row)),
  'picstagram:publish-post': (data, host) =>
    socialPublish(host, {
      kind: 'post',
      text: data.caption,
      location: data.location,
      mediaIds: data.mediaIds,
      commentsEnabled: data.commentsEnabled,
    }),
  'picstagram:publish-story': (data, host) =>
    socialPublish(host, { kind: 'story', text: data.body, mediaIds: [data.mediaId] }),
  'picstagram:set-post-status': (data, host) =>
    socialDone(host, `${PICSTAGRAM}/posts/${id(data.id)}/status`, 'PUT', { status: data.status }),
  'picstagram:react': (data, host) => react(host, data.id, data.kind === 'saved' ? 'save' : String(data.kind), Boolean(data.active)),
  'picstagram:comments': (data, host) =>
    social(host, async (s) => posts(s, (await s.call(`${PICSTAGRAM}/posts/${id(data.id)}`)).comments)),
  'picstagram:comment': (data, host) =>
    socialPublish(host, { kind: 'comment', parentId: data.id, text: data.body, replyToId: data.parentId }),
  'picstagram:remove-comment': (data, host) => socialDone(host, `${PICSTAGRAM}/posts/${id(data.id)}`, 'DELETE'),
  'picstagram:comment-react': (data, host) => react(host, data.id, 'like', Boolean(data.active)),
  'picstagram:stories': (_data, host) =>
    social(host, async (s) => posts(s, (await s.call(`${PICSTAGRAM}/stories`)).stories)),
  'picstagram:view-story': (data, host) => react(host, data.id, 'view', true),
  'picstagram:story-viewers': (data, host) =>
    social(host, async (s) => people(s, (await s.call(`${PICSTAGRAM}/posts/${id(data.id)}/viewers`)).viewers)),
  'picstagram:remove-story': (data, host) => socialDone(host, `${PICSTAGRAM}/posts/${id(data.id)}`, 'DELETE'),
  'picstagram:follow': (data, host) =>
    social(host, async (s) => {
      const body = await s.call(`${PICSTAGRAM}/follow`, 'PUT', { username: username(s, data.profileId), active: data.active });
      return { status: body.status === 'none' ? '' : body.status };
    }),
  'picstagram:respond-follow': (data, host) =>
    social(host, async (s) => {
      await s.call(`${PICSTAGRAM}/follow/respond`, 'PUT', { username: username(s, data.profileId), accepted: data.accept });
      return {};
    }),
  'picstagram:connections': (data, host) =>
    social(host, async (s) => {
      const [{ account }, shown] = await Promise.all([
        s.call('apps/picstagram/session'),
        s.call(`${PICSTAGRAM}/connections?${query({ list: data.mode, username: username(s, data.profileId) })}`),
      ]);
      const mine = await s.call(`${PICSTAGRAM}/connections?list=following`);
      const followed = new Set(rows(mine.accounts).map((a) => a.id));
      return (await people(s, shown.accounts)).map((p) => ({
        ...p,
        is_owner: p.id === (account as Row | null)?.id,
        is_following: followed.has(p.id),
      }));
    }),
  'picstagram:activities': (_data, host) =>
    social(host, async (s) =>
      Promise.all(rows((await s.call(`${PICSTAGRAM}/activities`)).activities).map((a) => toSocialActivity(s.phone, s.names, a)))
    ),
  'picstagram:mark-activities': (_data, host) => socialDone(host, `${PICSTAGRAM}/activities/read`, 'PUT', {}),
  'picstagram:block': (data, host) =>
    social(host, async (s) => {
      await s.call(`${PICSTAGRAM}/block`, 'PUT', { username: username(s, data.profileId), blocked: data.active });
      return {};
    }),
  'picstagram:report': (data, host) =>
    once(`picstagram:report:${JSON.stringify(data)}`, () =>
      socialDone(host, 'reports', 'POST', {
        app: 'picstagram',
        targetType: data.targetType === 'profile' ? 'account' : 'post',
        targetId: data.targetId,
        reason: REPORT_REASONS[String(data.reason)] ?? 'other',
        details: data.details,
      })
    ),
  'picstagram:admin-reports': (_data, host) =>
    social(host, async (s) => rows((await s.call('reports')).reports).map(toSocialReport)),
  'picstagram:admin-resolve-report': (data, host) =>
    once(`resolve:${String(data.id)}:${String(data.action)}`, () =>
      socialDone(host, `reports/${id(data.id)}`, 'POST', { action: data.action })
    ),
};

/** Feather: the same server rules as Picstagram, under other names. */
const FEATHER = 'feather';
/** Feather's sign-in form words a refused password differently from Picstagram's. */
const FEATHER_ERRORS: Record<string, string> = { ...SOCIAL_ERRORS, wrong_credentials: 'wrong_credentials', account_locked: 'rate_limited' };

const following = async (s: Social) =>
  new Set(rows((await s.call(`${FEATHER}/connections?list=following`)).accounts).map((a) => String(a.id)));

/** Posts with the follow button's state, which the server keeps apart. */
async function featherPosts(s: Social, value: unknown) {
  const [items, followed] = await Promise.all([posts(s, value), following(s)]);
  return items.map((post) => ({ ...post, is_following: followed.has(post.profile_id) }));
}

async function featherPeople(s: Social, value: unknown) {
  const [found, followed, { account }] = await Promise.all([people(s, value), following(s), s.call('apps/feather/session')]);
  return found.map((p) => ({
    ...p,
    is_owner: p.id === (account as Row | null)?.id,
    is_following: followed.has(p.id),
    followers: 0,
  }));
}

async function featherProfile(s: Social, name: string) {
  const { profile, posts: page } = await profilePage(s, name, FEATHER);
  return { profile, posts: page.items.map((post) => ({ ...post, is_following: profile.is_following })) };
}

const featherList = (host: PhoneHost, path: string) =>
  social(host, async (s) => ({ items: await featherPosts(s, (await s.call(`${FEATHER}/${path}`)).items) }));

const FEATHER_HANDLERS: Record<string, Handler> = {
  'feather:bootstrap': (_data, host) =>
    social(host, async (s) => {
      const { account } = await s.call('apps/feather/session');
      if (!account) return { onboarded: false };
      const [own, feed] = await Promise.all([featherProfile(s, ''), s.call(`${FEATHER}/explore`)]);
      return {
        onboarded: true,
        profile: own.profile,
        feed: { items: await featherPosts(s, feed.items) },
        suggestions: [],
        topics: [],
      };
    }),
  // The app's one form: sign in, or make the account.
  'feather:create-profile': (data, host) =>
    socialDone(host, `apps/feather/${data.mode === 'login' ? 'login' : 'register'}`, 'POST', {
      username: data.handle,
      password: data.password,
      displayName: data.displayName,
    }, FEATHER_ERRORS),
  'feather:logout': (_data, host) => socialDone(host, 'apps/feather/logout', 'POST', {}),
  'feather:update-profile': (data, host) =>
    social(host, async (s) => {
      const { account } = await s.call('apps/feather/session');
      if (data.handle && data.handle !== (account as Row | null)?.username) throw new Refused('handle_locked');
      await s.call('apps/feather/profile', 'PUT', {
        displayName: data.displayName,
        bio: data.bio,
        avatarMediaId: data.avatarId || undefined,
      });
      return {};
    }),
  'feather:feed': (data, host) => featherList(host, data.mode === 'following' ? 'feed' : 'explore'),
  'feather:explore': (data, host) =>
    social(host, async (s) => {
      const body = await s.call(`${FEATHER}/explore?${query({ search: data.search })}`);
      return { posts: await featherPosts(s, body.items), profiles: await featherPeople(s, body.accounts), topics: [] };
    }),
  'feather:network': (data, host) =>
    social(host, async (s) => {
      const body = await s.call(`${FEATHER}/explore?${query({ search: data.search })}`);
      return { results: await featherPeople(s, body.accounts), suggestions: [] };
    }),
  'feather:create-post': (data, host) =>
    socialDone(host, `${FEATHER}/posts`, 'POST', {
      kind: data.replyToId ? 'comment' : 'post',
      parentId: data.replyToId,
      text: data.body,
      mediaIds: data.mediaIds,
    }),
  'feather:react': (data, host) =>
    socialDone(host, `${FEATHER}/posts/${id(data.id)}/react`, 'PUT', {
      kind: data.kind === 'bookmark' ? 'save' : data.kind,
      active: data.active,
    }),
  'feather:bookmarks': (_data, host) => featherList(host, 'saved'),
  'feather:thread': (data, host) =>
    social(host, async (s) => {
      const body = await s.call(`${FEATHER}/posts/${id(data.id)}`);
      const [post] = await featherPosts(s, [body.post]);
      return { post, replies: await featherPosts(s, body.comments) };
    }),
  'feather:delete': (data, host) => socialDone(host, `${FEATHER}/posts/${id(data.id)}`, 'DELETE'),
  'feather:profile': (data, host) => social(host, (s) => featherProfile(s, username(s, data.profileId))),
  'feather:follow': (data, host) =>
    social(host, async (s) => {
      await s.call(`${FEATHER}/follow`, 'PUT', { username: username(s, data.profileId), active: data.active });
      return {};
    }),
  'feather:connections': (data, host) =>
    social(host, async (s) => {
      const body = await s.call(`${FEATHER}/connections?${query({ list: data.mode, username: username(s, data.profileId) })}`);
      return { items: await featherPeople(s, body.accounts) };
    }),
  'feather:remove-connection': (data, host) =>
    social(host, async (s) => {
      const name = username(s, data.profileId);
      if (data.mode === 'followers') await s.call(`${FEATHER}/followers/${id(name)}`, 'DELETE');
      else await s.call(`${FEATHER}/follow`, 'PUT', { username: name, active: false });
      return {};
    }),
  'feather:activities': (_data, host) =>
    social(host, async (s) =>
      Promise.all(
        rows((await s.call(`${FEATHER}/activities`)).activities).map(async (a) => {
          const activity = await toSocialActivity(s.phone, s.names, a);
          return { ...activity, kind: activity.kind === 'comment' ? 'reply' : activity.kind, read: Boolean(a.read) };
        })
      )
    ),
  'feather:mark-activities': (_data, host) => socialDone(host, `${FEATHER}/activities/read`, 'PUT', {}),
  'feather:block': (data, host) =>
    social(host, async (s) => {
      await s.call(`${FEATHER}/block`, 'PUT', { username: username(s, data.profileId), blocked: true });
      return {};
    }),
  'feather:report': (data, host) =>
    once(`feather:report:${JSON.stringify(data)}`, () =>
      socialDone(host, 'reports', 'POST', {
        app: 'feather',
        targetType: 'post',
        targetId: data.id,
        reason: REPORT_REASONS[String(data.reason)] ?? 'other',
        details: data.details,
      })
    ),
};

const messageError = (r: ApiResult) => (r.status === 429 ? fail('rate_limited') : apiError(r));

/** DarkChat: its own username and password; only usernames are ever shown. */
const DARKCHAT_ERRORS: Record<string, string> = {
  username_taken: 'handle_taken',
  account_exists: 'already_registered',
  account_not_found: 'profile_not_found',
};
const darkRefusal = (r: ApiResult) => {
  const code = String(r.body.error ?? 'request_failed');
  return fail(DARKCHAT_ERRORS[code] ?? code);
};
const darkCall = (host: PhoneHost, path: string, method: string, payload: unknown, reply: (body: ApiResult['body'], session: PhoneSession) => unknown) =>
  withState(host, async (session) => {
    const r = await session.api(path, method, payload);
    return r.ok ? ok(await reply(r.body, session)) : darkRefusal(r);
  });

/** The app's whole first screen: who is signed in and their chats. */
const darkInbox = (host: PhoneHost) =>
  withState(host, async (session) => {
    const who = await session.api('apps/darkchat/session');
    if (!who.ok) return darkRefusal(who);
    const account = who.body.account as Row | null;
    if (!account) return ok({ profile: null, contacts: [], conversations: [] });
    const r = await session.api('darkchat');
    if (!r.ok) return darkRefusal(r);
    return ok({ profile: toDarkProfile(account), contacts: [], conversations: rows(r.body.conversations).map(toDarkConversation) });
  });

/** The other account of a conversation, which block and report ask by. */
async function darkThread(session: PhoneSession, conversationId: unknown) {
  const r = await session.api(`darkchat/${id(conversationId)}`);
  return { r, other: (r.body.with ?? {}) as Row, messages: rows(r.body.messages) };
}

const darkSend = (host: PhoneHost, data: NuiData) =>
  withState(host, async (session) => {
    let mediaId: string | undefined;
    if (data.messageType === 'image') mediaId = String(data.mediaAssetId ?? '');
    else if (data.messageType === 'voice') {
      const blob = fromBase64(String(data.mediaPayload ?? ''), String(data.mediaMime ?? 'audio/webm'));
      const upload = await uploadMedia(mediaPhone(session), blob, {
        kind: 'voice',
        source: 'message',
        durationMs: String(Math.round(Number(data.mediaDurationMs) || 0)),
        waveform: waveformParam(data.mediaWaveform),
      });
      if (!upload.media) return fail(upload.error ?? 'request_failed');
      mediaId = upload.media.mediaId;
    } else if (data.messageType !== 'text') return fail('invalid_message');
    const r = await session.api(`darkchat/${id(data.conversationId)}`, 'POST', {
      body: data.body,
      ...(mediaId ? { mediaId } : {}),
      ...(data.replyToId ? { replyToId: data.replyToId } : {}),
    });
    if (!r.ok) return darkRefusal(r);
    const sent = (r.body.message ?? {}) as Row;
    if (sent.mediaId) host.messageMedia.set(String(sent.id), String(sent.mediaId));
    return ok(await toDarkMessage(mediaPhone(session), sent));
  });

const DARKCHAT_HANDLERS: Record<string, Handler> = {
  'darkchat:bootstrap': (_data, host) => darkInbox(host),
  // The app's one form: sign in, or make the account.
  'darkchat:create-profile': (data, host) =>
    withState(host, async (session) => {
      const r = await session.api(`apps/darkchat/${data.mode === 'login' ? 'login' : 'register'}`, 'POST', {
        username: data.username,
        password: data.password,
      });
      return r.ok ? darkInbox(host) : darkRefusal(r);
    }),
  'darkchat:logout': (_data, host) => darkCall(host, 'apps/darkchat/logout', 'POST', {}, () => ({})),
  'darkchat:update-profile': (data, host) =>
    darkCall(host, 'apps/darkchat/profile', 'PUT', { displayName: data.alias }, () => ({})),
  'darkchat:start': (data, host) =>
    darkCall(host, 'darkchat', 'POST', { username: String(data.identifier ?? '').trim().replace(/^@/, '') }, (b) => ({
      conversationId: (b.conversation as Row).id,
    })),
  'darkchat:thread': (data, host) =>
    withState(host, async (session) => {
      const { r, other, messages } = await darkThread(session, data.conversationId);
      if (!r.ok) return darkRefusal(r);
      for (const m of messages) if (m.mediaId) host.messageMedia.set(String(m.id), String(m.mediaId));
      const shown = await Promise.all(messages.map((m) => toDarkMessage(mediaPhone(session), m, messages)));
      return ok({
        conversation: {
          id: String(data.conversationId),
          peer: toDarkPeer(other),
          createdAt: shown[0]?.createdAt ?? new Date().toISOString(),
          disappearingSeconds: 0,
        },
        messages: shown,
      });
    }),
  'darkchat:send': (data, host) => darkSend(host, data),
  'darkchat:media': (data, host) =>
    withState(host, async (session) => {
      const mediaId = host.messageMedia.get(String(data.messageId ?? ''));
      const blob = mediaId ? await mediaBlob(mediaPhone(session), mediaId) : null;
      return blob ? ok({ mime: blob.type, payload: await toBase64(blob) }) : fail('not_found');
    }),
  'darkchat:block': (data, host) =>
    withState(host, async (session) => {
      const { r, other } = await darkThread(session, data.conversationId);
      if (!r.ok) return darkRefusal(r);
      const done = await session.api('darkchat/block', 'PUT', { username: other.username, blocked: data.blocked === true });
      return done.ok ? ok() : darkRefusal(done);
    }),
  // A report names the other account; a reported message is quoted to staff.
  'darkchat:report': (data, host) =>
    withState(host, async (session) => {
      const { r, other, messages } = await darkThread(session, data.conversationId);
      if (!r.ok) return darkRefusal(r);
      const quoted = messages.find((m) => m.id === data.messageId);
      const details = [String(data.details ?? ''), quoted ? `Message: "${String(quoted.body || 'a photo or voice note')}"` : '']
        .filter(Boolean)
        .join('\n');
      const sent = await session.api('reports', 'POST', {
        app: 'darkchat',
        targetType: 'account',
        targetId: other.id,
        reason: darkReportReason(data.reason),
        details,
      });
      return sent.ok ? ok() : darkRefusal(sent);
    }),
};

const NUI_HANDLERS: Record<string, Handler> = {
  ...APP_HANDLERS,
  ...COMPANY_HANDLERS,
  ...CREW_HANDLERS,
  ...PAGES_HANDLERS,
  ...MARKET_HANDLERS,
  ...MAIL_HANDLERS,
  ...PICSTAGRAM_HANDLERS,
  ...FEATHER_HANDLERS,
  ...DARKCHAT_HANDLERS,
  close: (_data, host) => {
    host.callbacks().onClose();
    return ok();
  },

  'development:bootstrap': async (_data, host) => {
    const session = host.session();
    const state = (await session?.ready(BOOTSTRAP_WAIT_MS)) ?? null;
    session?.adopt(state);
    host.booted();
    // A slow load re-hydrates the phone once the saved state arrives.
    if (session && !state) session.ready().then((loaded) => loaded && host.resync());
    return ok(buildBootstrap(host.character(), state));
  },

  'device:save': (data, host) =>
    withState(host, async (session, state) => {
      const namespace = typeof data.namespace === 'string' ? data.namespace : '';
      if (data.imei !== deviceIdentity(host.character(), state).imei) return fail('device_mismatch');
      // A locked phone holds no data yet; its defaults must never be saved.
      if (state.locked) return fail('passcode_required');
      return session.serialize(`ns:${namespace}`, async () => {
        // The host tracks the revision: a reply that missed the bundle's
        // timeout leaves the bundle one revision behind its own last save.
        const revision = session.revisions[namespace] ?? 0;
        const r = await session.api(`state/${encodeURIComponent(namespace)}`, 'PUT', {
          payload: data.payload,
          revision,
        });
        if (r.ok && Number.isInteger(r.body.revision)) {
          session.revisions[namespace] = r.body.revision;
          state.namespaces[namespace] = { payload: data.payload, revision: r.body.revision };
          return ok({ revision: r.body.revision });
        }
        if (r.status === 409) host.resync();
        return apiError(r);
      });
    }),

  'contacts:list': (_data, host) => withState(host, async (_session, state) => contactsReply(state)),
  'contacts:save': (data, host) =>
    writeContact(host, 'contacts', 'PUT', {
      id: data.id || undefined,
      name: data.name,
      number: data.phoneNumber,
      organization: data.organization,
      email: data.email,
      notes: data.notes,
    }),
  'contacts:favorite': (data, host) => writeContact(host, 'contacts', 'PUT', { id: data.id, favorite: data.favorite }),
  'contacts:delete': (data, host) => writeContact(host, `contacts/${encodeURIComponent(String(data.id ?? ''))}`, 'DELETE'),

  'notes:create': (data, host) =>
    writeNote(host, 'notes', 'PUT', { id: data.id, title: data.title, body: data.body, pinned: data.pinned }),
  'notes:update': (data, host) =>
    writeNote(host, 'notes', 'PUT', { id: data.id, title: data.title, body: data.body, pinned: data.pinned }),
  'notes:delete': (data, host) => writeNote(host, `notes/${encodeURIComponent(String(data.id ?? ''))}`, 'DELETE'),

  'security:unlock': (data, host) => securityCall(host, 'passcode/verify', { passcode: data.passcode }),
  'security:set-passcode': (data, host) => securityCall(host, 'passcode', { passcode: data.passcode }),
  'security:change-passcode': (data, host) =>
    securityCall(host, 'passcode/change', { currentPasscode: data.currentPasscode, newPasscode: data.newPasscode }),
  'security:disable-passcode': (data, host) => securityCall(host, 'passcode/disable', { passcode: data.passcode }),

  'banking:overview': (_data, host) => ok(getBankingOverview(host.character())),
  'banking:transfer': async (data, host) => {
    const amount = Number(data.amount);
    const number = typeof data.phoneNumber === 'string' ? data.phoneNumber : '';
    if (!Number.isInteger(amount) || amount <= 0 || !number) return fail('invalid_request');
    const { onTransaction } = host.callbacks();
    const session = host.session();
    if (!onTransaction || !session) return fail('not_supported');
    const recipient = await session.api(`directory/${encodeURIComponent(number)}`);
    if (!recipient.ok) return fail(recipient.status === 404 ? 'recipient_not_found' : 'request_failed');
    return moneyReply(onTransaction('transfer', amount, String(recipient.body.citizenId)), () =>
      getBankingOverview(host.character())
    );
  },

  'billing:overview': (data, host) =>
    ok(data.direction === 'sent' ? getBillingOverview([]) : getBillingOverview(host.character().fines || [])),
  'billing:list': (data, host) => ok(listInvoices(host.character().fines || [], data)),
  'billing:detail': (data, host) => {
    const fine = (host.character().fines || []).find((f) => f.id === data.id);
    return fine ? ok(toInvoice(fine)) : fail('invoice_not_found');
  },
  'billing:pay': (data, host) => {
    const fine = (host.character().fines || []).find((f) => f.id === data.id);
    if (!fine) return fail('invoice_not_found');
    if (fine.paid) return fail('already_paid');
    return moneyReply(host.callbacks().onPayFine?.(fine.id), () =>
      toInvoice({ ...fine, paid: true, paidAt: new Date().toISOString() })
    );
  },

  'garage:vehicles': async (_data, host) => {
    const game = await erlcRead('vehicles/mine');
    const spawned = Array.isArray(game?.vehicles) ? game.vehicles : null;
    return ok(getGarageOverview(host.character().vehicles || [], spawned));
  },
  // Not 'weather:get': the bundle's home screen widget would invent temperatures from it.
  'weather:now': async () => {
    const game = await erlcRead('weather');
    return game ? ok({ weather: game.weather ?? null, time: game.time ?? null }) : fail('unavailable');
  },
  'calls:dial': (data, host) => {
    const number = typeof data.phoneNumber === 'string' ? data.phoneNumber.trim() : '';
    const { canCall, onCallRefused } = host.callbacks();
    if (!number) return fail('invalid_number');
    if (canCall?.() === false) return fail('not_allowed');
    if (digits(number) === '911') return report911(host);
    return withState(host, async (session) => {
      const r = await session.api('calls', 'POST', { number });
      const call = toCall(r.body.call);
      if (!r.ok || !call) {
        const error = typeof r.body.error === 'string' ? r.body.error : 'request_failed';
        onCallRefused?.(error);
        return fail(DIAL_ERRORS[error] ?? error);
      }
      callCenter.apply(call);
      return ok(toAppCall(call));
    });
  },
  'calls:answer': (data) => callAction('answer', data),
  'calls:decline': (data) => callAction('decline', data),
  'calls:hangup': (data) => callAction('hangup', data),
  'calls:set-muted': async (data) => {
    const muted = data.enabled === true;
    return (await callCenter.setMuted(muted)) ? ok({ muted }) : fail('call_not_connected');
  },
  'messages:conversations': (_data, host) =>
    withState(host, async (session) => {
      const { r, list } = await conversations(session);
      return r.ok ? ok(list.map(toAppConversation)) : apiError(r);
    }),
  'messages:thread': (data, host) =>
    withState(host, async (session, state) => {
      const number = digits(data.phoneNumber);
      const { r, list } = await conversations(session);
      if (!r.ok) return apiError(r);
      const found = list.find((c) => digits(c.number) === number);
      if (!found) return ok([]);
      const thread = await session.api(`messages/${encodeURIComponent(found.conversationId)}`);
      if (!thread.ok) return apiError(thread);
      const messages: Record<string, unknown>[] = Array.isArray(thread.body.messages) ? thread.body.messages : [];
      // The server lists newest first; the app reads top to bottom.
      const own = digits(state.phoneNumber);
      return ok(await Promise.all([...messages].reverse().map((m) => threadMessage(host, session, m, own, number))));
    }),
  'messages:send': (data, host) =>
    withState(host, async (session, state) => {
      const number = digits(data.phoneNumber);
      const text = String(data.body ?? '').trim();
      let mediaId: string | undefined;
      if (data.messageType === 'image') mediaId = String(data.mediaAssetId ?? '');
      else if (data.messageType === 'voice') {
        const blob = fromBase64(String(data.mediaPayload ?? ''), String(data.mediaMime ?? 'audio/webm'));
        const upload = await uploadMedia(mediaPhone(session), blob, {
          kind: 'voice',
          source: 'message',
          durationMs: String(Math.round(Number(data.mediaDurationMs) || 0)),
          waveform: waveformParam(data.mediaWaveform),
        });
        if (!upload.media) return fail(upload.error ?? 'request_failed');
        mediaId = upload.media.mediaId;
      } else if (data.messageType !== 'text') {
        // Video, GIFs, contact cards and shared items have nowhere to be stored.
        return fail('sms_text_only');
      }
      const r = await session.api('messages', 'POST', { number, text, ...(mediaId ? { mediaId } : {}) });
      if (!r.ok) return messageError(r);
      return ok(await threadMessage(host, session, r.body.message ?? {}, digits(state.phoneNumber), number));
    }),
  'messages:delete': (data, host) =>
    withState(host, async (session) => {
      const numbers = Array.isArray(data.phoneNumbers) ? data.phoneNumbers.map(digits) : [];
      const { r, list } = await conversations(session);
      if (!r.ok) return apiError(r);
      for (const c of list.filter((c) => numbers.includes(digits(c.number)))) {
        const gone = await session.api(`messages/${encodeURIComponent(c.conversationId)}`, 'DELETE');
        if (!gone.ok) return apiError(gone);
      }
      return ok();
    }),
  'messages:media': (data, host) =>
    withState(host, async (session) => {
      // The app asks by message id.
      const mediaId = host.messageMedia.get(String(data.id ?? ''));
      const blob = mediaId ? await mediaBlob(mediaPhone(session), mediaId) : null;
      return blob ? ok({ mime: blob.type, payload: await toBase64(blob) }) : fail('not_found');
    }),

  // The camera: the app asks to upload, we answer with an address it "uploads" to.
  'media:requestUpload': (data, host) => {
    if (data.mediaType !== 'photo') return fail('unsupported');
    const requestId = `photo-${Date.now()}-${host.uploads.size}`;
    const correlationId = String(data.correlationId ?? '');
    host.uploads.set(requestId, { kind: 'photo', correlationId, params: { kind: 'photo', source: 'camera' } });
    host.push('media:uploadReady', {
      correlationId,
      requestId,
      mediaType: 'photo',
      presignedUrl: `${UPLOAD_PREFIX}${requestId}`,
      photo: { Encoding: 'jpg' },
    });
    return ok();
  },
  'media:completeUpload': (data, host) => finishUpload(host, data.requestId),
  'media:failUpload': (data, host) => finishUpload(host, data.requestId, String(data.error ?? 'upload_failed')),

  'memos:requestUpload': (data, host) => {
    const requestId = `memo-${Date.now()}-${host.uploads.size}`;
    const correlationId = String(data.correlationId ?? '');
    host.uploads.set(requestId, {
      kind: 'voice',
      correlationId,
      params: {
        kind: 'voice',
        source: 'memo',
        durationMs: String(Math.round(Number(data.durationMs) || 0)),
        waveform: waveformParam(data.waveform),
        title: String(data.title ?? ''),
      },
    });
    host.push('memos:uploadReady', { correlationId, requestId, presignedUrl: `${UPLOAD_PREFIX}${requestId}` });
    return ok();
  },
  'memos:completeUpload': (data, host) => finishUpload(host, data.requestId),
  'memos:failUpload': (data, host) => finishUpload(host, data.requestId, String(data.error ?? 'upload_failed')),
  'memos:cancelUpload': (data, host) => {
    host.uploads.delete(String(data.requestId));
    return ok();
  },
  'memos:list': (_data, host) =>
    withState(host, async (session) => {
      const { r, list } = await listMedia(session, 'voice');
      if (!r.ok) return apiError(r);
      return ok(await Promise.all(list.map(async (m) => toAppMemo(m, await mediaUrl(mediaPhone(session), m.mediaId)))));
    }),
  'memos:update': (data, host) =>
    withState(host, async (session) => {
      const r = await session.api(mediaPath(data.id), 'PUT', {
        ...(typeof data.title === 'string' ? { title: data.title } : {}),
        ...(typeof data.pinned === 'boolean' ? { favorite: data.pinned } : {}),
      });
      if (!r.ok) return apiError(r);
      const { list } = await listMedia(session, 'voice');
      const found = list.find((m) => m.mediaId === data.id);
      return found ? ok(toAppMemo(found, await mediaUrl(mediaPhone(session), found.mediaId))) : fail('not_found');
    }),
  'memos:delete': (data, host) =>
    withState(host, async (session) => {
      const r = await session.api(mediaPath(data.id), 'DELETE');
      return r.ok ? ok() : apiError(r);
    }),

  'gallery:list': (data, host) =>
    withState(host, async (session) => {
      const { r, list } = await listMedia(session, 'photo');
      if (!r.ok) return apiError(r);
      if (data.mediaType === 'video') return ok([]);
      const offset = Math.max(0, Number(data.offset) || 0);
      const page = list.filter((m) => !data.favoriteOnly || m.favorite).slice(offset, offset + (Number(data.limit) || list.length));
      return ok(await Promise.all(page.map(async (m) => toAppPhoto(m, await mediaUrl(mediaPhone(session), m.mediaId)))));
    }),
  'gallery:counts': (_data, host) =>
    withState(host, async (session) => {
      const { r, list } = await listMedia(session, 'photo');
      if (!r.ok) return apiError(r);
      const favorites = list.filter((m) => m.favorite).length;
      return ok({ all: list.length, photos: list.length, videos: 0, favorites, favoritePhotos: favorites, favoriteVideos: 0 });
    }),
  'gallery:favorite': (data, host) =>
    withState(host, async (session) => {
      const favorite = data.favorite === true;
      const r = await session.api(mediaPath(data.id), 'PUT', { favorite });
      return r.ok ? ok({ id: data.id, favorite }) : apiError(r);
    }),
  'gallery:delete': (data, host) =>
    withState(host, async (session) => {
      const r = await session.api(mediaPath(data.id), 'DELETE');
      host.push('media:deleteResult', { correlationId: data.correlationId, id: data.id, success: r.ok, error: r.body.error });
      return ok();
    }),
  'gallery:delete-many': (data, host) =>
    withState(host, async (session) => {
      const deletedIds: unknown[] = [];
      let error: unknown;
      for (const id of Array.isArray(data.ids) ? data.ids : []) {
        const r = await session.api(mediaPath(id), 'DELETE');
        if (r.ok) deletedIds.push(id);
        else error = r.body.error;
      }
      host.push('media:deleteManyResult', { correlationId: data.correlationId, deletedIds, success: !error, error });
      return ok();
    }),

  'calls:recents': (_data, host) =>
    withState(host, async (session) => {
      const r = await session.api('calls');
      if (!r.ok) return apiError(r);
      const calls: unknown[] = Array.isArray(r.body.calls) ? r.body.calls : [];
      return ok(calls.map(toCall).filter((c) => c !== null).map(toRecent));
    }),
  'calls:block': (data, host) =>
    withState(host, async (session) => {
      const number = typeof data.phoneNumber === 'string' ? data.phoneNumber : '';
      const r = await session.api('blocked', 'PUT', { number });
      if (!r.ok) return apiError(r);
      const call = callCenter.current();
      if (call?.number === number) await callCenter.act(call.status === 'ringing' && call.direction === 'in' ? 'decline' : 'hangup', call.id);
      return ok();
    }),
};

/** What to push when a reply may have arrived after the bundle gave up. */
const LATE_REPLY_RESYNC: Record<string, (host: PhoneHost) => void> = {
  'development:bootstrap': (host) => host.resync(),
  'contacts:save': (host) => host.push('contacts:changed'),
  'contacts:favorite': (host) => host.push('contacts:changed'),
  'contacts:delete': (host) => host.push('contacts:changed'),
  'notes:create': (host) => host.resync(),
  'notes:update': (host) => host.resync(),
  'notes:delete': (host) => host.resync(),
  'security:set-passcode': (host) => host.resync(),
  'security:change-passcode': (host) => host.resync(),
  'security:disable-passcode': (host) => host.resync(),
};

const isPhoneCloseKey = (e: KeyboardEvent) =>
  e.key === 'Escape' || e.key.toLowerCase() === 'x' || isPanelKeybind(e);
// The overlay's key handler toggles a panel on its own key, but it cannot
// see keys pressed inside the iframe, so there the panel key closes too.
const isPhoneFrameCloseKey = (e: KeyboardEvent) => isPhoneCloseKey(e) || isPanelKeybind(e, 'phone');

/**
 * NightPhone — Official Sky Phone OS Embed for Night Town RP.
 * Runs the compiled Vue 3 + Pinia phone OS from public/phone/index.html and
 * answers its NUI calls from the character and the /api/phone backend.
 */
export function NightPhone({
  isOpen,
  onClose,
  character,
  onTransaction,
  canCall,
  onCallRefused,
  onEmergency,
  onPickEmergency,
  onRinger,
  onPayFine,
}: NightPhoneProps) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const sessionRef = useRef<PhoneSession | null>(null);
  const latest = useRef({ character, callbacks: { onClose, onTransaction, onPayFine, canCall, onCallRefused, onEmergency, onPickEmergency, onRinger } });

  useEffect(() => {
    latest.current = { character, callbacks: { onClose, onTransaction, onPayFine, canCall, onCallRefused, onEmergency, onPickEmergency, onRinger } };
  });

  useRegisterWidgetRect('phone', isOpen, containerRef);

  // The phone OS stays mounted after its first open so reopening is instant;
  // while closed it animates out, then is hidden and ignores the mouse. Another
  // character or another handset starts over, so nothing carries across.
  const phone = activePhone(character);
  const phoneKey = `${character.citizenId}:${phoneDeviceId(phone) ?? ''}`;
  const [openedKey, setOpenedKey] = useState<string | null>(isOpen ? phoneKey : null);
  if (isOpen && openedKey !== phoneKey) setOpenedKey(phoneKey);
  const mounted = openedKey === phoneKey;

  const push = useCallback((type: string, data?: unknown) => {
    postToFrame(iframeRef.current, data === undefined ? { type } : { type, data });
  }, []);

  const resyncSession = useCallback(
    (session: PhoneSession) => {
      session.load().then((state) => {
        if (sessionRef.current !== session) return;
        session.adopt(state);
        push('device:updated', buildBootstrap(latest.current.character, state));
      });
    },
    [push]
  );

  // Counts the app's boots, so a call already under way is pushed to a new one.
  const [bootCount, setBootCount] = useState(0);
  const [host] = useState<PhoneHost>(() => ({
    character: () => latest.current.character,
    callbacks: () => latest.current.callbacks,
    session: () => sessionRef.current,
    resync: () => {
      if (sessionRef.current) resyncSession(sessionRef.current);
    },
    push,
    booted: () => setBootCount((n) => n + 1),
    uploads: new Map(),
    messageMedia: new Map(),
    mailIds: new MailIds(),
    socialNames: new Map(),
    capture: async () => {
      const take = window.nightosAPI?.takeCameraPhoto;
      const phone = containerRef.current;
      if (!take) return null;
      // The photo is of the game window; hiding covers the screen-copy fallback.
      if (phone) phone.style.opacity = '0';
      try {
        await new Promise((resolve) => setTimeout(resolve, 80));
        return await compressPhoto(await take());
      } catch (err) {
        console.warn('[NightPhone] no photo:', err);
        return null;
      } finally {
        if (phone) phone.style.opacity = '1';
      }
    },
  }));

  // The call, shown (and rung) by the phone app once it runs.
  const call = useSyncExternalStore(callCenter.subscribe, callCenter.current);
  useEffect(() => {
    const ready = Boolean(sessionRef.current?.booted);
    latest.current.callbacks.onRinger?.(ready);
    if (!ready || !call) return;
    push(call.direction === 'in' && call.status === 'ringing' ? 'call:incoming' : 'call:state', toAppCall(call));
  }, [call, bootCount, push]);

  // The saved state is loaded before the bundle boots: a taken phone that is
  // still locked has to boot on its lock screen, which the address decides.
  const [boot, setBoot] = useState<{ key: string; locked: boolean } | null>(null);
  useEffect(() => {
    if (!mounted) return;
    const session = new PhoneSession(character.citizenId, phoneDeviceId(activePhone(latest.current.character)));
    session.onGone = () => latest.current.callbacks.onClose();
    sessionRef.current = session;
    latest.current.callbacks.onRinger?.(false);
    session.load().then((state) => {
      if (sessionRef.current === session) setBoot({ key: phoneKey, locked: Boolean(state?.locked) });
    });
  }, [mounted, phoneKey, character.citizenId]);

  // The app reloads its messages when one arrives, and when it is brought back
  // up. Not while closed: an open thread would mark it read unseen.
  useEffect(() => {
    if (!isOpen) return;
    const reload = () => {
      if (sessionRef.current?.booted) push('messages:changed');
    };
    reload();
    window.addEventListener(NEW_MESSAGE_EVENT, reload);
    return () => window.removeEventListener(NEW_MESSAGE_EVENT, reload);
  }, [isOpen, push]);

  // An open CityWarn reloads when the server says something changed.
  useEffect(() => {
    if (!isOpen) return;
    const reload = () => {
      if (!sessionRef.current?.booted) return;
      push('citywarn:changed', {});
      push('companies:changed', {});
      push('darkchat:changed', {});
    };
    window.addEventListener(PHONE_SIGNAL_EVENT, reload);
    return () => window.removeEventListener(PHONE_SIGNAL_EVENT, reload);
  }, [isOpen, push]);

  // Balances and fines changed on the server: the banking and billing apps reload.
  useEffect(() => {
    if (!sessionRef.current?.booted) return;
    push('banking:changed', {});
    push('billing:changed');
  }, [character.cash, character.bank, character.fines, push]);

  // Close via Escape, X or the close key (the phone key is the overlay's toggle)
  useEffect(() => {
    if (!isOpen) return;

    const handler = (e: KeyboardEvent) => {
      const activeTag = document.activeElement?.tagName;
      const isInputActive =
        activeTag === 'INPUT' ||
        activeTag === 'TEXTAREA' ||
        (document.activeElement as HTMLElement)?.isContentEditable;
      if (isInputActive) return;

      if (isPhoneCloseKey(e)) {
        e.preventDefault();
        onClose();
      }
    };

    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [isOpen, onClose]);

  const attachFrameCloseKeys = useFrameCloseKeys(isPhoneFrameCloseKey, onClose);
  const onFrameLoad = useCallback((e: SyntheticEvent<HTMLIFrameElement>) => {
    attachFrameCloseKeys(e);
    const frame = e.currentTarget.contentWindow;
    if (frame?.fetch) catchUploads(frame, (token, file) => receiveUpload(host, token, file));
  }, [attachFrameCloseKeys, host]);

  const handleMessage = useCallback(
    (message: FrameMessage) => {
      if (message.type !== 'NUI_CALL' || typeof message.endpoint !== 'string' || message.id === undefined) return;
      const { endpoint, id } = message;
      const data: NuiData = message.data && typeof message.data === 'object' ? message.data : {};
      const handler = Object.hasOwn(NUI_HANDLERS, endpoint) ? NUI_HANDLERS[endpoint] : null;
      const started = performance.now();

      Promise.resolve()
        .then(() => (handler ? handler(data, host) : fail('not_supported')))
        .catch((err: unknown) => {
          console.warn(`[NightPhone] ${endpoint} failed:`, err);
          return fail('request_failed');
        })
        .then((response) => {
          postToFrame(iframeRef.current, { type: 'NUI_RESPONSE', id, response });
          if (response.success && performance.now() - started > LATE_REPLY_MS) LATE_REPLY_RESYNC[endpoint]?.(host);
        });
    },
    [host]
  );

  useFrameMessages(iframeRef, isOpen, handleMessage);

  if (!mounted) return null;

  return (
    <motion.div
      key={phoneKey}
      ref={containerRef}
      initial={{ opacity: 0, y: 120, scale: 0.92 }}
      animate={
        isOpen
          ? { opacity: 1, y: 0, scale: 1, visibility: 'visible' }
          : { opacity: 0, y: 120, scale: 0.92, transitionEnd: { visibility: 'hidden' } }
      }
      transition={{ type: 'spring', damping: 26, stiffness: 280 }}
      aria-hidden={!isOpen}
      className={`fixed z-[6000] w-[390px] h-[844px] bottom-5 right-5 flex flex-col select-none rounded-[52px] overflow-hidden ${isOpen ? 'pointer-events-auto' : 'pointer-events-none'}`}
      style={{
        transformOrigin: 'bottom right',
        filter: 'drop-shadow(0 24px 48px rgba(0, 0, 0, 0.7))',
        background: 'transparent',
        backgroundColor: 'transparent',
      }}
    >
      {boot?.key === phoneKey && (
        <iframe
          ref={iframeRef}
          src={`./phone/index.html?browserPreview=1&apiBase=/${boot.locked ? '&lockScreenPreview' : ''}`}
          className="w-full h-full border-none"
          title="NightPhone • NightOS"
          allow="microphone; camera"
          style={{
            background: 'transparent',
            backgroundColor: 'transparent',
            overflow: 'hidden',
          }}
          onLoad={onFrameLoad}
        />
      )}
    </motion.div>
  );
}
