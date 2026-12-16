/**
 * Coordinate Engine & Zone Evaluator for NightOS Overlay (Roblox ERLC)
 * - Evaluates proximity to interactive landmarks (ATMs, Dealerships).
 * - Detects entry/exit of Safe Zones & Red Zones.
 * - Supports live ERLC Private Server API polling + local Dev Teleporter presets.
 */

import { useSyncExternalStore } from 'react';
import { resolvePostalAndStreet } from '@/lib/erlcPostals';

export type LandmarkCategory = 'atms' | 'services' | 'dealerships' | 'gas' | 'police' | 'hospital' | 'custom';
export type InteractiveType = 'atm' | 'vehicleshop' | 'service' | 'gas' | 'police' | 'hospital' | 'custom';
export type ZoneClassification = 'safe' | 'red' | 'police' | 'hospital' | 'custom';

export interface PolygonVertex {
  pctX: number;
  pctY: number;
  lx: number;
  lz: number;
  worldX: number;
  worldZ: number;
}

export interface InteractivePoint {
  id: string;
  type: InteractiveType;
  category: LandmarkCategory;
  name: string;
  label: string;
  x: number;
  z: number;
  radius: number;
  postalCode?: string;
  pctX?: number;
  pctY?: number;
  worldX?: number;
  worldZ?: number;
}

export interface BoundingZone {
  id: string;
  type: ZoneClassification;
  name: string;
  label: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  polygon?: PolygonVertex[];
  areaStuds?: number;
  postalCode?: string;
  color?: string;
}

export const DEFAULT_PRIVATE_SERVER_CODE = 'NTT';
export const TARGET_PLACE_ID = '2534724415';

export interface ErlcKillLog {
  Killed: string; // "PlayerName:Id" (e.g. "JohnDoe:123456")
  Timestamp: number; // Unix timestamp in seconds
  Killer: string; // "PlayerName:Id" (e.g. "Officer_Jane:654321")
}

export interface ErlcPlayerEntry {
  Team?: string;
  Player?: string; // "PlayerName:Id"
  Callsign?: string;
  Location?: {
    LocationX: number;
    LocationZ: number;
    PostalCode?: string;
    StreetName?: string;
    BuildingNumber?: string;
  };
  Permission?: string;
  WantedStars?: number;
}

export interface ErlcServerData {
  Name?: string;
  OwnerId?: number;
  CoOwnerIds?: number[];
  CurrentPlayers?: number;
  MaxPlayers?: number;
  JoinKey?: string;
  AccVerifiedReq?: string;
  TeamBalance?: boolean;
  Players?: ErlcPlayerEntry[];
  Staff?: Record<string, Record<string, string>>;
  JoinLogs?: Array<{ Join: boolean; Timestamp: number; Player: string }>;
  Queue?: number[];
  KillLogs?: ErlcKillLog[];
  CommandLogs?: Array<{ Player: string; Timestamp: number; Command: string }>;
  ModCalls?: Array<{ Caller: string; Moderator: string; Timestamp: number }>;
  EmergencyCalls?: Array<any>;
  Vehicles?: Array<any>;
}

/**
 * Official ER:LC Tools conversion math for Summer County:
 *   LocationX, LocationZ from API:
 *   world z = -5426.232 + 2 * LocationX
 *   world x =  4641.842 - 2 * LocationZ
 *   summer map px:
 *     mapX = 5.5 * LocationX + 125.9
 *     mapY = 5.5 * LocationZ + 126.9
 */
export function erlcLocationToMapPx(lx: number, lz: number) {
  return {
    x: 5.5 * lx + 125.9,
    y: 5.5 * lz + 126.9,
  };
}

export function erlcLocationToPercent(lx: number, lz: number) {
  const { x, y } = erlcLocationToMapPx(lx, lz);
  return {
    pctX: Math.max(0, Math.min(100, (x / 29700) * 100)),
    pctY: Math.max(0, Math.min(100, (y / 29700) * 100)),
  };
}

export function worldStudsToErlcLocation(worldX: number, worldZ: number) {
  return {
    lx: (worldZ + 5426.232) / 2,
    lz: (4641.842 - worldX) / 2,
  };
}

export function pctToErlcLocation(pctX: number, pctY: number): PolygonVertex {
  const mapPxX = (pctX / 100) * 29700;
  const mapPxY = (pctY / 100) * 29700;
  const lx = (mapPxX - 125.9) / 5.5;
  const lz = (mapPxY - 126.9) / 5.5;
  const worldX = 4641.842 - 2 * lz;
  const worldZ = -5426.232 + 2 * lx;
  return {
    pctX: Math.round(pctX * 100) / 100,
    pctY: Math.round(pctY * 100) / 100,
    lx: Math.round(lx * 10) / 10,
    lz: Math.round(lz * 10) / 10,
    worldX: Math.round(worldX * 10) / 10,
    worldZ: Math.round(worldZ * 10) / 10,
  };
}

export function worldStudsToPercent(worldX: number, worldZ: number) {
  const { lx, lz } = worldStudsToErlcLocation(worldX, worldZ);
  return erlcLocationToPercent(lx, lz);
}

/**
 * Calculates polygon area in Roblox studs² using Gauss's Shoelace formula
 */
export function calculatePolygonAreaStuds(
  points: Array<{ worldX: number; worldZ: number }>
): number {
  if (!points || points.length < 3) return 0;
  let area = 0;
  for (let i = 0; i < points.length; i++) {
    const j = (i + 1) % points.length;
    area += points[i].worldX * points[j].worldZ;
    area -= points[j].worldX * points[i].worldZ;
  }
  return Math.round(Math.abs(area) / 2);
}

/**
 * Standard Ray-Casting algorithm for point-in-polygon test
 */
export function isPointInPolygon(
  px: number,
  pz: number,
  polygon: Array<{ lx?: number; x?: number; lz?: number; z?: number }>
): boolean {
  if (!polygon || polygon.length < 3) return false;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].lx ?? (polygon[i] as any).x ?? 0;
    const zi = polygon[i].lz ?? (polygon[i] as any).z ?? 0;
    const xj = polygon[j].lx ?? (polygon[j] as any).x ?? 0;
    const zj = polygon[j].lz ?? (polygon[j] as any).z ?? 0;

    const intersect =
      zi > pz !== zj > pz && px < ((xj - xi) * (pz - zi)) / (zj - zi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

// Official Night Town RP Landmarks & Interactive Systems (17 ATMs & Real Dealerships)
export const ERLC_INTERACTIVES: InteractivePoint[] = [
  // ─── 1. Real ATMs across Liberty County ───
  { id: 'atm_1', type: 'atm', category: 'atms', name: 'Liberty ATM #1 (River City)', label: 'Use ATM Terminal (NightATM)', x: 1524.4, z: 4218.4, radius: 40, postalCode: '210' },
  { id: 'atm_2', type: 'atm', category: 'atms', name: 'Liberty ATM #2 (Downtown Bank)', label: 'Use ATM Terminal (NightATM)', x: 1719.5, z: 3723.3, radius: 40, postalCode: '212' },
  { id: 'atm_3', type: 'atm', category: 'atms', name: 'Liberty ATM #3 (Commercial Blvd)', label: 'Use ATM Terminal (NightATM)', x: 3291.5, z: 3738.2, radius: 40, postalCode: '315' },
  { id: 'atm_4', type: 'atm', category: 'atms', name: 'Liberty ATM #4 (Civic Center)', label: 'Use ATM Terminal (NightATM)', x: 3004.0, z: 3322.2, radius: 40, postalCode: '302' },
  { id: 'atm_5', type: 'atm', category: 'atms', name: 'Liberty ATM #5 (Fairview Gas)', label: 'Use ATM Terminal (NightATM)', x: 3994.6, z: 1462.0, radius: 40, postalCode: '104' },
  { id: 'atm_6', type: 'atm', category: 'atms', name: 'Liberty ATM #6 (Highland District)', label: 'Use ATM Terminal (NightATM)', x: 1628.4, z: 3330.6, radius: 40, postalCode: '220' },
  { id: 'atm_7', type: 'atm', category: 'atms', name: 'Liberty ATM #7 (Transit Center)', label: 'Use ATM Terminal (NightATM)', x: 3355.8, z: 3618.7, radius: 40, postalCode: '318' },
  { id: 'atm_8', type: 'atm', category: 'atms', name: 'Liberty ATM #8 (Bayside Boardwalk)', label: 'Use ATM Terminal (NightATM)', x: 1468.2, z: 4024.4, radius: 40, postalCode: '208' },
  { id: 'atm_9', type: 'atm', category: 'atms', name: 'Liberty ATM #9 (Market Square)', label: 'Use ATM Terminal (NightATM)', x: 2100.9, z: 3721.3, radius: 40, postalCode: '225' },
  { id: 'atm_10', type: 'atm', category: 'atms', name: 'Liberty ATM #10 (Suburbs Depot)', label: 'Use ATM Terminal (NightATM)', x: 3007.5, z: 3488.4, radius: 40, postalCode: '305' },
  { id: 'atm_11', type: 'atm', category: 'atms', name: 'Liberty ATM #11 (West Station)', label: 'Use ATM Terminal (NightATM)', x: 1277.5, z: 3718.0, radius: 40, postalCode: '201' },
  { id: 'atm_12', type: 'atm', category: 'atms', name: 'Liberty ATM #12 (Springfield Gas)', label: 'Use ATM Terminal (NightATM)', x: 1346.9, z: 1104.9, radius: 40, postalCode: '501' },
  { id: 'atm_13', type: 'atm', category: 'atms', name: 'Liberty ATM #13 (East Plaza)', label: 'Use ATM Terminal (NightATM)', x: 4047.1, z: 1288.9, radius: 40, postalCode: '108' },
  { id: 'atm_14', type: 'atm', category: 'atms', name: 'Liberty ATM #14 (Highway Service)', label: 'Use ATM Terminal (NightATM)', x: 4020.6, z: 1213.8, radius: 40, postalCode: '109' },
  { id: 'atm_15', type: 'atm', category: 'atms', name: 'Liberty ATM #15 (Central Terminal)', label: 'Use ATM Terminal (NightATM)', x: 1274.0, z: 3718.0, radius: 40, postalCode: '201' },
  { id: 'atm_16', type: 'atm', category: 'atms', name: 'Liberty ATM #16 (Central Terminal 2)', label: 'Use ATM Terminal (NightATM)', x: 1270.6, z: 3718.0, radius: 40, postalCode: '201' },
  { id: 'atm_17', type: 'atm', category: 'atms', name: 'Liberty ATM #17 (Farmlands Junction)', label: 'Use ATM Terminal (NightATM)', x: 2785.3, z: 1747.1, radius: 40, postalCode: '405' },

  // ─── 2. Real Dealerships & Auto Garages ───
  { id: 'shop_dealer_1', type: 'vehicleshop', category: 'dealerships', name: "Joe's Auto Body (East Dealership)", label: "Browse Vehicle Catalog (Joe's Dealership)", x: 4134.0, z: 1409.5, radius: 50, postalCode: '110' },
  { id: 'shop_dealer_2', type: 'vehicleshop', category: 'dealerships', name: "Chop Shop & Customs", label: "Browse Custom Motors (Chop Shop)", x: 3451.7, z: 2380.4, radius: 50, postalCode: '320' },
  { id: 'shop_dealer_3', type: 'vehicleshop', category: 'dealerships', name: "Mike's Auto Body (Central Dealership)", label: "Browse Vehicle Catalog (Mike's Dealership)", x: 1826.2, z: 3339.7, radius: 50, postalCode: '215' },
];

// Official Night Town RP Safe & Red Zones
export const ERLC_ZONES: BoundingZone[] = [];

export interface CoordinateState {
  /** Official ER:LC API map units, not Roblox world studs. */
  x: number;
  z: number;
  postalCode: string;
  streetName: string;
  nearbyInteractive: InteractivePoint | null;
  activeZone: ZoneClassification | null;
  activeZoneDetails: BoundingZone | null;
  team: 'Police' | 'Sheriff' | 'Fire' | 'Civilian' | 'DOT';
  isLiveApiConnected: boolean;
}

// Dynamic Custom Zones & Interactive Points managed via Map Editor / Region Editor
let customZones: BoundingZone[] = [];
let customInteractives: InteractivePoint[] = [];

export function getAllZones(): BoundingZone[] {
  return [...ERLC_ZONES, ...customZones];
}

export function getAllInteractives(): InteractivePoint[] {
  return [...ERLC_INTERACTIVES, ...customInteractives];
}

// Initial Spawn Position: Reset to clean origin (0, 0)
let coordinateState: CoordinateState = {
  x: 0,
  z: 0,
  postalCode: '',
  streetName: '',
  nearbyInteractive: null,
  activeZone: null,
  activeZoneDetails: null,
  team: 'Civilian',
  isLiveApiConnected: false,
};

const listeners = new Set<() => void>();
function notify() {
  listeners.forEach((listener) => listener());
}

// Subscribers compare snapshots by identity, so a status change needs a new object.
function setLiveApiConnected(connected: boolean) {
  if (coordinateState.isLiveApiConnected === connected) return;
  coordinateState = { ...coordinateState, isLiveApiConnected: connected };
  notify();
}

function evaluatePosition(x: number, z: number) {
  // 1. Proximity to interactives
  let foundInteractive: InteractivePoint | null = null;
  const allInteractives = getAllInteractives();
  for (const point of allInteractives) {
    if (point.radius <= 0 || (point.x === 0 && point.z === 0)) continue;
    const dist = Math.hypot(point.x - x, point.z - z);
    if (dist <= point.radius) {
      foundInteractive = point;
      break;
    }
  }

  // 2. Zone containment (Bounding Box + Polygon Ray-Casting)
  let foundZone: BoundingZone | null = null;
  const allZones = getAllZones();
  for (const zone of allZones) {
    if (x >= zone.minX && x <= zone.maxX && z >= zone.minZ && z <= zone.maxZ) {
      if (zone.polygon && zone.polygon.length >= 3) {
        if (isPointInPolygon(x, z, zone.polygon)) {
          foundZone = zone;
          break;
        }
      } else {
        foundZone = zone;
        break;
      }
    }
  }

  return {
    nearbyInteractive: foundInteractive,
    activeZone: foundZone ? foundZone.type : null,
    activeZoneDetails: foundZone,
  };
}

/**
 * Matches an ER:LC `Username:RobloxId` tag against the identity that the
 * Electron log watcher (or the manual override in Settings) discovered.
 * Only the immutable Roblox id and the exact Roblox username are accepted:
 * character names and citizen ids are roleplay data and must never decide who
 * the player is in the game.
 */
export function matchErlcPlayer(
  rawTarget: string,
  robloxId?: string,
  robloxUsername?: string
): boolean {
  if (!rawTarget) return false;

  const separator = rawTarget.lastIndexOf(':');
  const rawName = (separator >= 0 ? rawTarget.slice(0, separator) : rawTarget).trim();
  const rawId = separator >= 0 ? rawTarget.slice(separator + 1).trim() : '';

  const targetId = String(robloxId || '').trim();
  if (targetId && rawId && rawId === targetId) return true;

  const targetName = String(robloxUsername || '').trim().toLowerCase();
  if (!targetName) return false;

  const cleanRawName = rawName.toLowerCase();
  return (
    cleanRawName === targetName ||
    cleanRawName.replace(/_/g, ' ') === targetName.replace(/_/g, ' ')
  );
}

const killListeners = new Set<(kill: ErlcKillLog) => void>();
let lastProcessedKillTimestamp = Math.floor(Date.now() / 1000);
let hasCalibratedKills = false;
let lastKnownPlayerString: string | null = null;

function processKillLogs(
  killLogs: ErlcKillLog[],
  robloxId?: string,
  robloxUsername?: string
) {
  if (!Array.isArray(killLogs)) return;

  // The first batch after start (or a reset) only sets the watermark: kill
  // timestamps come from the ER:LC server, whose clock may run ahead of this
  // PC, so earlier kills must not count as new. An empty batch calibrates too,
  // so a later first kill is still reported.
  if (!hasCalibratedKills) {
    const newest = killLogs.reduce((max, k) => Math.max(max, Number(k.Timestamp) || 0), 0);
    lastProcessedKillTimestamp = Math.max(lastProcessedKillTimestamp, newest);
    hasCalibratedKills = true;
    return;
  }

  const newKills = killLogs
    .filter((k) => Number(k.Timestamp) > lastProcessedKillTimestamp)
    .sort((a, b) => Number(a.Timestamp) - Number(b.Timestamp));

  for (const kill of newKills) {
    lastProcessedKillTimestamp = Math.max(lastProcessedKillTimestamp, Number(kill.Timestamp) || 0);

    const isMatch = matchErlcPlayer(kill.Killed, robloxId, robloxUsername);
    if (isMatch) {
      console.log(`[ERLC KillLog] Player downed: ${kill.Killed} by ${kill.Killer} at ts ${kill.Timestamp}`);
      killListeners.forEach((listener) => {
        try {
          listener(kill);
        } catch (err) {
          console.error('[ERLC KillLog] Error in kill listener:', err);
        }
      });
    }
  }
}

let rateLimitCooldownUntil = 0;

export const coordinateEngine = {
  getState: () => coordinateState,
  subscribe: (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },

  /**
   * Subscribes to ER:LC Server API kill events
   */
  onKill: (listener: (kill: ErlcKillLog) => void) => {
    killListeners.add(listener);
    return () => {
      killListeners.delete(listener);
    };
  },

  /**
   * Dev Sandbox / Testing: Simulates an ER:LC API kill log event
   */
  simulateKill: (killerName?: string, victimName?: string) => {
    const fakeKill: ErlcKillLog = {
      Killed: victimName || (lastKnownPlayerString || 'ActivePlayer:1'),
      Killer: killerName || 'Officer_Jane:654321',
      Timestamp: Math.floor(Date.now() / 1000),
    };
    killListeners.forEach((listener) => listener(fakeKill));
  },

  /**
   * Resets the kill timestamp watermark
   */
  resetKillWatermark: () => {
    lastProcessedKillTimestamp = Math.floor(Date.now() / 1000);
    hasCalibratedKills = false;
  },

  /**
   * Updates ER:LC API LocationX/LocationZ and re-evaluates proximity & zones.
   */
  updatePosition: (
    x: number,
    z: number,
    postal?: string,
    street?: string,
    team?: CoordinateState['team']
  ) => {
    const { nearbyInteractive, activeZone, activeZoneDetails } = evaluatePosition(x, z);

    // Auto-resolve postal and street from official ER:LC postal directory if not explicitly provided
    let resolvedPostal = postal;
    let resolvedStreet = street;
    if (!resolvedPostal || !resolvedStreet) {
      const match = resolvePostalAndStreet(x, z);
      if (!resolvedPostal) resolvedPostal = match.postal;
      if (!resolvedStreet) resolvedStreet = match.street;
    }

    coordinateState = {
      ...coordinateState,
      x,
      z,
      postalCode: resolvedPostal || coordinateState.postalCode,
      streetName: resolvedStreet || coordinateState.streetName,
      nearbyInteractive,
      activeZone,
      activeZoneDetails,
      team: team || coordinateState.team,
    };
    notify();
  },

  /**
   * Sets player team (Police, Civilian, etc.)
   */
  setTeam: (team: CoordinateState['team']) => {
    coordinateState = { ...coordinateState, team };
    notify();
  },

  /**
   * Fast-travel presets for testing
   */
  teleportToPreset: (presetKey?: string) => {
    if (presetKey === 'spawn') {
      coordinateEngine.updatePosition(950, 2150, '101', 'Night Town Civic Plaza');
    } else if (presetKey === 'atm') {
      coordinateEngine.updatePosition(1120, 2310, '210', 'Night Town Bank Avenue');
    } else if (presetKey === 'dealership') {
      coordinateEngine.updatePosition(1260, 2210, '105', 'Night Town Commercial Blvd');
    } else if (presetKey === 'safe_hq') {
      coordinateEngine.updatePosition(1820, 1590, '218', 'Night Town Police Street');
    } else if (presetKey === 'red_bank') {
      coordinateEngine.updatePosition(1110, 2320, '209', 'Night Town Bank Alley');
    } else if (presetKey === 'red_jewelry') {
      coordinateEngine.updatePosition(1400, 2150, '112', 'Night Town Diamond Way');
    } else {
      coordinateEngine.updatePosition(0, 0, '', 'Night Town RP Origin');
    }
  },

  /**
   * Reads the server-side ER:LC proxy.
   *
   * The renderer never talks to api.erlc.gg and never sees the server key: the
   * key would ship in the bundle and the browser preflight is rejected anyway.
   * `electron/server/erlc.ts` owns the shared 4s cache and the 429 cooldown.
   */
  fetchErlcPlayerData: async (robloxId?: string, robloxUsername?: string) => {
    const id = String(robloxId || '').trim();
    const username = String(robloxUsername || '').trim();
    if (!id && !username) return null;
    if (Date.now() < rateLimitCooldownUntil) return null;

    try {
      const params = new URLSearchParams();
      if (id) params.set('robloxId', id);
      if (username) params.set('username', username);

      const resp = await fetch(`/api/erlc/player?${params.toString()}`, {
        headers: { Accept: 'application/json' },
      });

      if (resp.status === 429 || resp.status === 503) {
        // Throttled, not disconnected: the last state stands during the cooldown.
        rateLimitCooldownUntil = Date.now() + (resp.status === 429 ? 15_000 : 30_000);
        return null;
      }
      if (!resp.ok) {
        setLiveApiConnected(false);
        return null;
      }

      const data = (await resp.json()) as {
        success?: boolean;
        online?: boolean;
        player?: ErlcPlayerEntry | null;
        killLogs?: ErlcKillLog[];
      };

      if (!data?.success || !data.online) {
        setLiveApiConnected(false);
        return null;
      }

      // 1. Process KillLogs for player incapacitation
      if (Array.isArray(data.killLogs)) {
        processKillLogs(data.killLogs, id, username);
      }

      // 2. The server already matched the player by Roblox id / username
      const match = data.player || null;
      if (!match) {
        setLiveApiConnected(false);
        return null;
      }

      lastKnownPlayerString = match.Player || lastKnownPlayerString;

      if (match.Location) {
        const locationX = Number(match.Location.LocationX);
        const locationZ = Number(match.Location.LocationZ);
        // Location 0 is valid, so it cannot be handled as a falsy fallback.
        const lx = Number.isFinite(locationX) ? locationX : coordinateState.x;
        const lz = Number.isFinite(locationZ) ? locationZ : coordinateState.z;
        const postal = String(match.Location.PostalCode || coordinateState.postalCode);
        const street = String(match.Location.StreetName || coordinateState.streetName);
        const team = (match.Team || coordinateState.team) as CoordinateState['team'];

        coordinateEngine.updatePosition(lx, lz, postal, street, team);
      }

      setLiveApiConnected(true);
      return match;
    } catch {
      setLiveApiConnected(false);
      return null;
    }
  },

  // ─── Dynamic Map & Region Editor Management ───
  getAllZones,
  getAllInteractives,

  saveRegion: async (zone: BoundingZone): Promise<boolean> => {
    const idx = customZones.findIndex((z) => z.id === zone.id);
    if (idx >= 0) {
      customZones[idx] = zone;
    } else {
      customZones.push(zone);
    }
    coordinateEngine.updatePosition(coordinateState.x, coordinateState.z);

    try {
      if (typeof window !== 'undefined' && window.nightosAPI?.db?.saveRegion) {
        await window.nightosAPI.db.saveRegion(zone);
      } else {
        await fetch('/api/map/regions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(zone),
        });
      }
      return true;
    } catch (err) {
      console.error('[CoordinateEngine] Error saving region:', err);
      return false;
    }
  },

  deleteRegion: async (id: string): Promise<boolean> => {
    customZones = customZones.filter((z) => z.id !== id);
    coordinateEngine.updatePosition(coordinateState.x, coordinateState.z);

    try {
      if (typeof window !== 'undefined' && window.nightosAPI?.db?.deleteRegion) {
        await window.nightosAPI.db.deleteRegion(id);
      } else {
        await fetch('/api/map/regions', {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id }),
        });
      }
      return true;
    } catch (err) {
      console.error('[CoordinateEngine] Error deleting region:', err);
      return false;
    }
  },

  saveInteractive: async (point: InteractivePoint): Promise<boolean> => {
    const idx = customInteractives.findIndex((p) => p.id === point.id);
    if (idx >= 0) {
      customInteractives[idx] = point;
    } else {
      customInteractives.push(point);
    }
    coordinateEngine.updatePosition(coordinateState.x, coordinateState.z);

    try {
      if (typeof window !== 'undefined' && window.nightosAPI?.db?.saveInteractive) {
        await window.nightosAPI.db.saveInteractive(point);
      } else {
        await fetch('/api/map/interactives', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(point),
        });
      }
      return true;
    } catch (err) {
      console.error('[CoordinateEngine] Error saving interactive:', err);
      return false;
    }
  },

  deleteInteractive: async (id: string): Promise<boolean> => {
    customInteractives = customInteractives.filter((p) => p.id !== id);
    coordinateEngine.updatePosition(coordinateState.x, coordinateState.z);

    try {
      if (typeof window !== 'undefined' && window.nightosAPI?.db?.deleteInteractive) {
        await window.nightosAPI.db.deleteInteractive(id);
      } else {
        await fetch('/api/map/interactives', {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id }),
        });
      }
      return true;
    } catch (err) {
      console.error('[CoordinateEngine] Error deleting interactive:', err);
      return false;
    }
  },

  syncFromDatabase: async () => {
    try {
      if (typeof window !== 'undefined' && window.nightosAPI?.db) {
        if (window.nightosAPI.db.getRegions) {
          const regions = await window.nightosAPI.db.getRegions();
          if (Array.isArray(regions)) {
            customZones = regions;
          }
        }
        if (window.nightosAPI.db.getInteractives) {
          const interactives = await window.nightosAPI.db.getInteractives();
          if (Array.isArray(interactives)) {
            customInteractives = interactives;
          }
        }
      } else {
        const regRes = await fetch('/api/map/regions');
        if (regRes.ok) {
          const data = await regRes.json();
          if (Array.isArray(data.regions)) customZones = data.regions;
        }
        const intRes = await fetch('/api/map/interactives');
        if (intRes.ok) {
          const data = await intRes.json();
          if (Array.isArray(data.interactives)) customInteractives = data.interactives;
        }
      }
      coordinateEngine.updatePosition(coordinateState.x, coordinateState.z);
    } catch (err) {
      console.warn('[CoordinateEngine] Database sync fallback:', err);
    }
  },
};

// Initial sync on startup
if (typeof window !== 'undefined') {
  coordinateEngine.syncFromDatabase();
}

export function useCoordinates() {
  return useSyncExternalStore(coordinateEngine.subscribe, coordinateEngine.getState);
}
