/**
 * NightOS Unified Roleplay Engine & Central Game Store
 * - Single Source of Truth for Character, Economy, Garage & Inventory.
 * - Live binding to real MongoDB Atlas database (MainNTRP / night_town_rp).
 * - Zero local mock persistence: clean slate at zero data.
 * - Built-in anti-exploit validation (negative funds, NaN amounts, float rounding, duplicate plates).
 * - React 18 useSyncExternalStore compatibility with zero tearing.
 */

import { permissionStore } from '@/lib/permissions';
import { useSyncExternalStore } from 'react';
import type { CharacterData, OwnedVehicle, InventoryItem, CharacterJob, CharacterFine } from '@/types';
import { isRearrange } from './inventoryRules';
import { adminApi } from './adminApi';

// A character with no stored inventory holds nothing: the server gives the
// starter kit when it creates a character.
export const EMPTY_INVENTORY: readonly (InventoryItem | null)[] = Object.freeze(Array(24).fill(null));

// Fallback Blank Template when characters list is empty (clean zero slate)
export const BLANK_CHARACTER_TEMPLATE: CharacterData = {
  id: '',
  name: 'No Character',
  citizenId: '000',
  personaType: 'main',
  dateOfBirth: '2000-01-01',
  gender: 'male',
  phone: '555-0000',
  cash: 0,
  bank: 0,
  crypto: 0,
  job: {
    name: 'unemployed',
    label: 'Unemployed',
    grade: 0,
    gradeName: 'Citizen',
    isDuty: false,
  },
  inventory: Array(24).fill(null),
  vehicles: [],
  fines: [],
  metadata: {
    health: 100,
    armor: 0,
    hunger: 100,
    thirst: 100,
  },
};

// Initial State: ZERO mock characters - pure blank slate
const DEFAULT_CHARACTERS: CharacterData[] = [];

export interface GameStoreState {
  characters: CharacterData[];
  selectedCharIndex: number;
}

// Strict sanitizer to prevent integer overflows, float exploits, and negative balance injection
function sanitizeAmount(amount: unknown): number | null {
  if (typeof amount !== 'number' || !Number.isFinite(amount) || isNaN(amount) || amount <= 0) {
    return null;
  }
  const floored = Math.floor(amount);
  return floored > 0 ? floored : null;
}

// In-Memory Global State (clean zero slate)
let state: GameStoreState = {
  characters: DEFAULT_CHARACTERS,
  selectedCharIndex: 0,
};

// Reactive External Store Subscriptions
const listeners = new Set<() => void>();

function notify() {
  listeners.forEach((listener) => listener());
}

type MoneyTransactionType = 'withdraw' | 'deposit' | 'transfer' | 'fine_payment' | 'valet_fee' | 'dev_grant';

export interface MoneyResult {
  success: boolean;
  error?: string;
  cash?: number;
  bank?: number;
}

function updateCharacterWhere(match: (c: CharacterData) => boolean, update: (c: CharacterData) => CharacterData) {
  if (!state.characters.some(match)) return;
  state = { ...state, characters: state.characters.map((c) => (match(c) ? update(c) : c)) };
  notify();
}

// The server refuses an inventory save made from a copy older than its own
// (e.g. another citizen gave this one an item) and answers with what it has.
// Saves of one character run one at a time and send the inventory as it is
// when the save starts, so each carries the revision the previous returned.
const inventorySaves = new Map<string, Promise<void>>();

function setInventoryRevision(citizenId: string, revision: string | null | undefined) {
  if (revision === undefined) return;
  const target = state.characters.find((c) => c.citizenId === citizenId);
  if (target) target.inventoryRevision = revision;
}

// The last inventory the server confirmed, per character. A save the server
// refuses puts this copy back, so the panel never shows items the player
// doesn't really hold.
const confirmedInventory = new Map<string, (InventoryItem | null)[]>();

/** Adopts an inventory the server answered with and remembers it as confirmed. */
function adoptServerInventory(citizenId: string, items: unknown, revision?: string | null) {
  if (!Array.isArray(items) || items.length !== 24) return;
  const stored = items as (InventoryItem | null)[];
  confirmedInventory.set(citizenId, stored);
  updateCharacterWhere((c) => c.citizenId === citizenId, (c) => ({ ...c, inventory: stored }));
  setInventoryRevision(citizenId, revision);
}

/** Tells the inventory panel that the server refused a change (it shows a toast). */
function inventoryRefused(reason: string) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('night:inventory-refused', { detail: { reason } }));
}

function persistInventory(citizenId: string | undefined) {
  if (typeof window === 'undefined' || !citizenId) return;
  const save = window.nightosAPI?.db?.updateInventory;
  if (!save) return;
  const run = async () => {
    const char = state.characters.find((c) => c.citizenId === citizenId);
    if (!char?.inventory) return;
    const sent = char.inventory;
    const res = await save(citizenId, sent, char.inventoryRevision);
    setInventoryRevision(citizenId, res.revision);
    if (res.success) {
      confirmedInventory.set(citizenId, sent);
      return;
    }
    if (res.conflict && Array.isArray(res.items) && res.items.length === 24) {
      adoptServerInventory(citizenId, res.items, res.revision);
      return;
    }
    if (res.refused) {
      // Not a plain rearrange, or an item the catalogue doesn't know:
      // go back to what the server holds.
      if (Array.isArray(res.items) && res.items.length === 24) {
        adoptServerInventory(citizenId, res.items, res.revision);
      } else {
        const confirmed = confirmedInventory.get(citizenId);
        if (confirmed) updateCharacterWhere((c) => c.citizenId === citizenId, (c) => ({ ...c, inventory: confirmed }));
      }
      inventoryRefused(res.error || 'inventory_items_changed');
    }
  };
  const next = (inventorySaves.get(citizenId) ?? Promise.resolve())
    .then(run)
    .catch((err) => console.error('[GameStore] Error saving inventory:', err));
  inventorySaves.set(citizenId, next);
}

// Responses can arrive out of order; per character, only a response newer than
// the last one applied may set balances.
let lastMoneyRequest = 0;
const lastAppliedMoneyRequest = new Map<string, number>();

/** Mirrors the server's fee (services/moneyTransactions.js), which is the one charged. */
export const VALET_FEE = 250;
const BANK_UNREACHABLE = 'Bank server unreachable';

async function postVehicleState(plate: string, vehicleState: OwnedVehicle['state']): Promise<{ success: boolean; error?: string }> {
  try {
    const response = await fetch(`/api/player/vehicle/${encodeURIComponent(plate)}/state`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-nightos-client': 'desktop' },
      body: JSON.stringify({ state: vehicleState }),
    });
    const body = await response.json().catch(() => ({}));
    return response.ok ? { success: true } : { success: false, error: body.error || 'request_failed' };
  } catch {
    return { success: false, error: 'request_failed' };
  }
}

function setLocalVehicle(citizenId: string, plate: string, vehicleState: OwnedVehicle['state']) {
  updateCharacterWhere(
    (c) => c.citizenId === citizenId,
    (c) => ({ ...c, vehicles: (c.vehicles || []).map((v) => (v.plate === plate ? { ...v, state: vehicleState } : v)) })
  );
}

/**
 * The server checks the balance and moves the money; the store only adopts
 * the balances it answers with, so the client never decides a balance.
 */
async function postMoneyTransaction(tx: {
  type: MoneyTransactionType;
  amount?: number;
  target?: string;
  fineId?: string;
}): Promise<MoneyResult & { fine?: CharacterFine }> {
  const char = gameStore.getActiveCharacter();
  if (!char.citizenId) return { success: false, error: 'No active character' };
  const requestId = ++lastMoneyRequest;

  let response: Response;
  let body: { success?: boolean; cash?: number; bank?: number; message?: string; error?: string; fine?: CharacterFine };
  try {
    response = await fetch(`/api/player/character/${encodeURIComponent(char.citizenId)}/money/transaction`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-nightos-client': 'desktop' },
      body: JSON.stringify({ ...tx, robloxId: char.robloxId }),
    });
    body = await response.json().catch(() => ({}));
  } catch {
    return { success: false, error: BANK_UNREACHABLE };
  }

  // A refused transfer that was refunded still reports the current balances.
  const { cash, bank } = body;
  if (typeof cash === 'number' && typeof bank === 'number' && requestId > (lastAppliedMoneyRequest.get(char.citizenId) ?? 0)) {
    lastAppliedMoneyRequest.set(char.citizenId, requestId);
    updateCharacterWhere((c) => c.citizenId === char.citizenId, (c) => ({ ...c, cash, bank }));
  }

  if (!response.ok || !body.success) {
    return { success: false, error: body.message || body.error || 'Transaction rejected' };
  }
  return { success: true, cash, bank, fine: body.fine };
}

/** Job ids the backend treats as police (its default POLICE_JOB_IDS). */
export const POLICE_JOB_IDS = ['police', 'sheriff', 'state_police', 'highway_patrol', 'swat'];

/** Exact, case-insensitive job id match; a job's label never counts. */
export function isPoliceJob(job: CharacterJob | string | undefined | null): boolean {
  if (!job) return false;
  const id = String(typeof job === 'string' ? job : (job.name ?? '')).trim().toLowerCase();
  return id !== '' && POLICE_JOB_IDS.includes(id);
}

let valetOrder: { plate: string; result: Promise<{ success: boolean; error?: string }> } | null = null;

async function deliverByValet(plate: string): Promise<{ success: boolean; error?: string }> {
  const char = gameStore.getActiveCharacter();
  const vehicle = (char.vehicles || []).find((v) => v.plate === plate);
  if (!vehicle) return { success: false, error: 'vehicle_not_found' };
  if (vehicle.state === 'impounded') return { success: false, error: 'vehicle_impounded' };
  if (char.bank < VALET_FEE) return { success: false, error: 'insufficient_funds' };

  const moved = await postVehicleState(plate, 'out');
  if (!moved.success) {
    if (moved.error === 'vehicle_impounded') setLocalVehicle(char.citizenId, plate, 'impounded');
    return moved;
  }
  const paid = await postMoneyTransaction({ type: 'valet_fee' });
  // With no answer the fee may have been taken, so the car stays delivered.
  if (!paid.success && paid.error !== BANK_UNREACHABLE) {
    await postVehicleState(plate, vehicle.state);
    return { success: false, error: paid.error };
  }
  setLocalVehicle(char.citizenId, plate, 'out');
  return { success: paid.success, error: paid.error };
}

export const gameStore = {
  // Snapshot getter for useSyncExternalStore
  getState: (): GameStoreState => state,

  subscribe: (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },

  // Get active character (with safe blank fallback)
  getActiveCharacter: (): CharacterData => {
    return state.characters[state.selectedCharIndex] || state.characters[0] || BLANK_CHARACTER_TEMPLATE;
  },

  // Set characters received from MongoDB Atlas
  setCharactersFromServer: (chars: CharacterData[]) => {
    confirmedInventory.clear();
    for (const c of chars) {
      if (c.citizenId && Array.isArray(c.inventory)) confirmedInventory.set(c.citizenId, c.inventory);
    }
    state = {
      characters: chars,
      selectedCharIndex: Math.max(0, Math.min(chars.length - 1, state.selectedCharIndex)),
    };
    notify();
  },

  // Drop everything tied to the signed-in account (used on logout).
  resetSession: () => {
    state = {
      characters: DEFAULT_CHARACTERS,
      selectedCharIndex: 0,
    };
    notify();
  },

  // Fetch player characters directly from backend API (legacy fallback).
  // Relative by default so the local single-origin proxy handles it.
  syncFromServer: async (robloxId: string, apiBaseUrl = ''): Promise<boolean> => {
    try {
      const response = await fetch(`${apiBaseUrl}/api/player/${robloxId}/characters`);
      if (response.ok) {
        const data = await response.json();
        if (Array.isArray(data.characters)) {
          gameStore.setCharactersFromServer(data.characters);
          return true;
        }
      }
    } catch (err) {
      console.warn('[GameStore] Server sync offline, running in verified memory mode:', err);
    }
    return false;
  },

  // Loads the verified owner's characters from the backend
  syncFromMongo: async (robloxId?: string): Promise<CharacterData[]> => {
    const owner = String(robloxId || '').trim();
    if (!/^\d{1,25}$/.test(owner)) {
      // No verified Roblox identity yet. The main process refuses id-less
      // queries, and showing every character in the database would let one
      // player spawn as somebody else's persona.
      gameStore.setCharactersFromServer([]);
      return [];
    }

    if (typeof window !== 'undefined' && window.nightosAPI?.db?.getCharacters) {
      try {
        const docs = await window.nightosAPI.db.getCharacters(owner);
        if (Array.isArray(docs)) {
          gameStore.setCharactersFromServer(docs);
          console.log(`✓ [GameStore] Synced ${docs.length} character(s) from MongoDB Atlas`);
          return docs;
        }
      } catch (err) {
        console.error('[GameStore] MongoDB Atlas sync failed:', err);
      }
    }
    return state.characters;
  },

  // Character Management
  selectCharacter: (index: number) => {
    if (index >= 0 && index < state.characters.length) {
      state = { ...state, selectedCharIndex: index };
      notify();
    }
  },

  createCharacter: async (
    newChar: Partial<CharacterData> & { name: string; citizenId?: string },
    robloxId?: string
  ): Promise<CharacterData | null> => {
    // Characters are owned by a real Roblox account. Without the id we would
    // have to invent a fake owner (`rbx_default`), which silently merges every
    // player into one account — refuse instead.
    const ownerRobloxId = String(robloxId || '').trim();
    if (!/^\d{1,25}$/.test(ownerRobloxId)) {
      console.warn('[GameStore] Refusing to create a character without a valid Roblox id.');
      return null;
    }

    // Main (slot 0) and Secondary (slot 1), as many as the account's roles give.
    if (state.characters.length >= permissionStore.get().characterSlots) {
      return null;
    }

    const personaType: 'main' | 'secondary' =
      state.characters.length === 0 ? 'main' : 'secondary';

    const citizenId = newChar.citizenId || String(Math.floor(100 + Math.random() * 900));
    // No default PIN: without one the player sets it at the first ATM visit.
    const pin = /^\d{4}$/.test(String(newChar.pin ?? '')) ? String(newChar.pin) : undefined;
    const iban = newChar.iban || `OK${citizenId.padStart(6, '0')}`;
    const deviceId = `dev_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const imei = `35${Math.floor(1000000000000 + Math.random() * 9000000000000)}`;
    const phoneNumber = newChar.phone || `555-0${citizenId}`;

    const isPolice = isPoliceJob(newChar.job);

    const starterInventory: (InventoryItem | null)[] = [
      {
        id: `item_phone_${citizenId}`,
        name: 'phone',
        label: 'NightPhone 15 Pro',
        count: 1,
        icon: '📱',
        weight: 0.3,
        description: 'Smart personal communication device with live GPS & Secure OS',
        useTime: 500,
        metadata: {
          deviceId,
          imei,
          phoneNumber,
          ownerCitizenId: citizenId,
          label: `${newChar.name}'s Phone`,
        },
      },
      {
        id: `item_radio_${citizenId}`,
        name: 'radio',
        label: 'NightRadio',
        count: 1,
        icon: '📻',
        weight: 0.8,
        description: 'Secure tactical comms frequency tuner',
        useTime: 1000,
        metadata: {
          frequency: '100.0',
          channel: '1',
        },
      },
      {
        id: `item_card_${citizenId}`,
        name: 'bank_card',
        label: 'NightTown Visa Debit',
        count: 1,
        icon: '💳',
        weight: 0.05,
        description: 'Personal Debit Card for ATM and Point of Sale transactions',
        useTime: 300,
        metadata: {
          cardNumber: `4532-8819-${Math.floor(1000 + Math.random() * 9000)}-${citizenId.padStart(4, '0')}`,
          iban,
          accountHolder: newChar.name,
        },
      },
      {
        id: isPolice ? `item_badge_${citizenId}` : `item_id_${citizenId}`,
        name: isPolice ? 'police_badge' : 'id_card',
        label: isPolice ? 'Official Police Badge' : 'Night Town ID Card',
        count: 1,
        icon: isPolice ? '🛡️' : '🪪',
        weight: 0.1,
        description: isPolice ? 'Law Enforcement Officer Badge & Warrant Card' : 'Department of Motor Vehicles ID',
        useTime: 400,
        metadata: isPolice
          ? {
              badgeNumber: citizenId,
              officerName: newChar.name,
              department: 'Liberty County Police Department',
              rank: 'Officer',
              callsign: `1-A-${citizenId}`,
              issueDate: new Date().toISOString().split('T')[0],
            }
          : {
              citizenId,
              holderName: newChar.name,
              dateOfBirth: newChar.dateOfBirth || '2000-01-01',
              gender: newChar.gender || 'male',
            },
      },
      { id: `item_water_${citizenId}`, name: 'water', label: 'Water Bottle', count: 3, icon: '💧', weight: 0.5, description: 'Restores hydration (+25%)', useTime: 2000 },
      { id: `item_burger_${citizenId}`, name: 'burger', label: 'Burger', count: 2, icon: '🍔', weight: 0.3, description: 'Restores hunger (+30%)', useTime: 2500 },
      ...Array(18).fill(null),
    ];

    const char: CharacterData = {
      ...newChar,
      id: newChar.id || `char_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      citizenId,
      robloxId,
      iban,
      pin,
      personaType: newChar.personaType || personaType,
      dateOfBirth: newChar.dateOfBirth || '2000-01-01',
      gender: newChar.gender || 'male',
      phone: phoneNumber,
      cash: Math.max(0, newChar.cash ?? 500),
      bank: Math.max(0, newChar.bank ?? 5000),
      crypto: 0,
      shirtId: newChar.shirtId || '',
      pantsId: newChar.pantsId || '',
      headId: newChar.headId || '',
      hairId: newChar.hairId || '',
      acc1: newChar.acc1 || '',
      job: newChar.job || {
        name: 'unemployed',
        label: 'Civilian',
        grade: 0,
        gradeName: 'Citizen',
        isDuty: false,
      },
      inventory: newChar.inventory || starterInventory,
      vehicles: newChar.vehicles || [],
      fines: newChar.fines || [],
      metadata: newChar.metadata || {
        health: 100,
        armor: 0,
        hunger: 100,
        thirst: 100,
      },
    };

    // The server assigns the real citizenId (with its IBAN, phone and starter
    // inventory). Keeping the local draft would aim every later write, and the
    // avatar baseline, at an id the server does not know.
    let stored: CharacterData = char;
    if (typeof window !== 'undefined' && window.nightosAPI?.db?.createCharacter) {
      const saved = await window.nightosAPI.db.createCharacter(char, ownerRobloxId).catch((err) => {
        console.error('[GameStore] Failed to persist character to MongoDB:', err);
        return null;
      });
      // A character the server did not save would fail every later write.
      if (!saved?.citizenId) return null;
      stored = saved;
    }

    state = {
      characters: [...state.characters, stored],
      selectedCharIndex: state.characters.length,
    };
    notify();

    return stored;
  },

  deleteCharacter: (index: number) => {
    if (index < 0 || index >= state.characters.length) return;
    const target = state.characters[index];
    if (!target) return;

    const filtered = state.characters.filter((_, i) => i !== index);
    state = {
      characters: filtered,
      selectedCharIndex: 0,
    };
    notify();

    // Persist deletion to MongoDB Atlas
    if (typeof window !== 'undefined' && window.nightosAPI?.db?.deleteCharacter && target.citizenId) {
      const restore = () => {
        if (state.characters.some((c) => c.citizenId === target.citizenId)) return;
        state = { ...state, characters: [...state.characters, target] };
        notify();
      };
      window.nightosAPI.db.deleteCharacter(target.citizenId)
        .then((deleted) => {
          if (!deleted) restore();
        })
        .catch((err) => {
          console.error('[GameStore] Failed to delete character:', err);
          restore();
        });
    }
  },

  // The server stored a new PIN (atmPinApi.set). It keeps only a hash, so the
  // local copy drops every plaintext PIN and picks up the inventory revision
  // (the bank card item changed on the server).
  pinSaved: (citizenId: string, revision?: string | null) => {
    updateCharacterWhere(
      (c) => c.citizenId === citizenId,
      (c) => {
        const { pin: _pin, bankPin: _bankPin, ...rest } = c;
        return {
          ...rest,
          pinSet: true,
          inventory: c.inventory?.map((it) => {
            if (!it || it.name !== 'bank_card' || !it.metadata || !('cardPin' in it.metadata)) return it;
            const { cardPin: _cardPin, ...metadata } = it.metadata;
            return { ...it, metadata };
          }),
        };
      }
    );
    setInventoryRevision(citizenId, revision);
  },

  // ==========================================
  // ECONOMY & BANKING TRANSACTIONS (ANTI-EXPLOIT)
  // ==========================================

  withdrawMoney: (amount: number): Promise<MoneyResult> => {
    const validAmount = sanitizeAmount(amount);
    if (!validAmount) return Promise.resolve({ success: false, error: 'Invalid transaction amount' });
    return postMoneyTransaction({ type: 'withdraw', amount: validAmount });
  },

  depositMoney: (amount: number): Promise<MoneyResult> => {
    const validAmount = sanitizeAmount(amount);
    if (!validAmount) return Promise.resolve({ success: false, error: 'Invalid transaction amount' });
    return postMoneyTransaction({ type: 'deposit', amount: validAmount });
  },

  transferMoney: async (amount: number, target: string): Promise<MoneyResult> => {
    const validAmount = sanitizeAmount(amount);
    if (!validAmount) return { success: false, error: 'Invalid transfer amount' };
    const char = gameStore.getActiveCharacter();
    const key = target.trim().toUpperCase();
    if (key === char.citizenId || key === char.iban?.toUpperCase()) {
      return { success: false, error: 'Cannot transfer to yourself' };
    }

    const res = await postMoneyTransaction({ type: 'transfer', amount: validAmount, target: target.trim() });
    if (res.success) {
      // The server credited the recipient; mirror it when it is one of this
      // account's own characters so the roster stays accurate.
      updateCharacterWhere(
        (c) => c.citizenId === key || c.iban?.toUpperCase() === key,
        (c) => ({ ...c, bank: c.bank + validAmount })
      );
    }
    return res;
  },

  /** The server reads the amount from the stored fine and pays it once. */
  payFine: async (fineId: string): Promise<MoneyResult & { fine?: CharacterFine }> => {
    const char = gameStore.getActiveCharacter();
    const targetFine = (char.fines || []).find((f) => f.id === fineId);
    if (!targetFine) return { success: false, error: 'Fine not found' };
    if (targetFine.paid) return { success: false, error: 'Fine already paid' };

    const res = await postMoneyTransaction({ type: 'fine_payment', fineId });
    if (!res.success) return res;

    const paid = res.fine ?? { ...targetFine, paid: true };
    updateCharacterWhere(
      (c) => c.citizenId === char.citizenId,
      (c) => ({ ...c, fines: (c.fines || []).map((f) => (f.id === fineId ? paid : f)) })
    );
    return { ...res, fine: paid };
  },

  /** Reloads a character's fines from the server, e.g. after an officer fined them. */
  refreshFines: async (citizenId: string): Promise<void> => {
    if (!citizenId || !state.characters.some((c) => c.citizenId === citizenId)) return;
    try {
      const response = await fetch(`/api/player/character/${encodeURIComponent(citizenId)}/fines`, {
        headers: { 'x-nightos-client': 'desktop' },
      });
      const body = await response.json().catch(() => ({}));
      if (response.ok && Array.isArray(body.fines)) {
        updateCharacterWhere((c) => c.citizenId === citizenId, (c) => ({ ...c, fines: body.fines }));
      }
    } catch {
      // The next character sync brings the fines anyway.
    }
  },

  /**
   * Phone valet. The car moves first and the fee is taken after, so a car the
   * server will not move (impounded, jail) is never paid for.
   */
  requestValet: (plate: string): Promise<{ success: boolean; error?: string }> => {
    // One order at a time: a second call would be charged again.
    if (valetOrder) {
      return valetOrder.plate === plate ? valetOrder.result : Promise.resolve({ success: false, error: 'valet_busy' });
    }
    const result = deliverByValet(plate).finally(() => {
      valetOrder = null;
    });
    valetOrder = { plate, result };
    return result;
  },

  /** Development servers only; production refuses it. */
  grantDevCash: (amount: number): Promise<MoneyResult> => {
    const validAmount = sanitizeAmount(amount);
    if (!validAmount) return Promise.resolve({ success: false, error: 'Invalid amount' });
    return postMoneyTransaction({ type: 'dev_grant', amount: validAmount });
  },

  // ==========================================
  // VEHICLE DEALERSHIP & GARAGE OWNERSHIP
  // ==========================================

  /**
   * The backend owns the price and the balance check; the client only names
   * the model, so a tampered iframe cannot buy a vehicle for any price.
   */
  purchaseVehicle: async (data: {
    model: string;
    paymentType: 'cash' | 'bank';
  }): Promise<{ success: boolean; error?: string; vehicle?: OwnedVehicle }> => {
    const char = gameStore.getActiveCharacter();
    if (!char.citizenId) {
      return { success: false, error: 'No active character' };
    }

    let response: Response;
    let body: {
      vehicle?: OwnedVehicle;
      cash?: number;
      bank?: number;
      message?: string;
      error?: string;
    };
    try {
      response = await fetch(
        `/api/player/character/${encodeURIComponent(char.citizenId)}/vehicle/purchase`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-nightos-client': 'desktop' },
          body: JSON.stringify({
            model: data.model,
            paymentType: data.paymentType,
            robloxId: char.robloxId,
          }),
        }
      );
      body = await response.json().catch(() => ({}));
    } catch {
      return { success: false, error: 'Dealership server unreachable' };
    }

    if (!response.ok || !body.vehicle) {
      return { success: false, error: body.message || body.error || 'Transaction rejected' };
    }

    const vehicle = body.vehicle;
    const updatedCharacters = state.characters.map((c) => {
      if (c.citizenId !== char.citizenId) return c;
      return {
        ...c,
        cash: typeof body.cash === 'number' ? body.cash : c.cash,
        bank: typeof body.bank === 'number' ? body.bank : c.bank,
        vehicles: [...(c.vehicles || []), vehicle],
      };
    });

    state = { ...state, characters: updatedCharacters };
    notify();

    return { success: true, vehicle };
  },

  // ==========================================
  // INVENTORY ITEM MANAGEMENT
  // ==========================================

  /**
   * Rearranges the active character's inventory (move, swap, split, merge).
   * Anything that adds, removes or changes an item is refused here, as the
   * server refuses it; items change only through server actions.
   */
  updateInventorySlots: (slots: (InventoryItem | null)[]): boolean => {
    if (!Array.isArray(slots) || slots.length !== 24) return false;
    const char = gameStore.getActiveCharacter();
    if (!isRearrange(char.inventory || EMPTY_INVENTORY, slots)) {
      console.warn('[GameStore] Refused an inventory change that is not a rearrange.');
      return false;
    }

    const updatedCharacters = state.characters.map((c, i) => {
      if (i !== state.selectedCharIndex) return c;
      return { ...c, inventory: slots };
    });
    state = { ...state, characters: updatedCharacters };
    notify();

    persistInventory(char.citizenId);
    return true;
  },

  /**
   * Uses one of a consumable item. The server removes it and applies the
   * effect (health, hunger, thirst); the store adopts what it answers with.
   */
  useInventoryItem: async (slotIndex: number): Promise<{ success: boolean; error?: string }> => {
    const char = gameStore.getActiveCharacter();
    if (!char.citizenId) return { success: false, error: 'No active character' };
    const item = (char.inventory || EMPTY_INVENTORY)[slotIndex];
    if (!item) return { success: false, error: 'Slot is empty' };
    const itemRoute = typeof window !== 'undefined' ? window.nightosAPI?.db?.useItem : undefined;
    if (!itemRoute) return { success: false, error: 'not_available' };

    const res = await itemRoute(char.citizenId, slotIndex, item.name, char.inventoryRevision);
    if (Array.isArray(res.items)) adoptServerInventory(char.citizenId, res.items, res.revision);
    if (res.success && res.metadata) {
      const metadata = res.metadata;
      updateCharacterWhere((c) => c.citizenId === char.citizenId, (c) => ({ ...c, metadata: { ...(c.metadata || { health: 100, armor: 0, hunger: 100, thirst: 100 }), ...metadata } as CharacterData['metadata'] }));
    }
    return { success: res.success, error: res.error };
  },

  transferInventoryItem: async (
    targetCitizenId: string,
    slotIndex: number,
    amount = 1
  ): Promise<{ success: boolean; error?: string }> => {
    const char = gameStore.getActiveCharacter();
    if (!char.citizenId) return { success: false, error: 'No active character' };
    if (char.citizenId === targetCitizenId) return { success: false, error: 'Cannot transfer to yourself' };

    const item = (char.inventory || EMPTY_INVENTORY)[slotIndex];
    if (!item) return { success: false, error: 'Slot is empty' };

    const safeAmount = Math.max(1, Math.min(amount, item.count));
    if (typeof window === 'undefined' || !window.nightosAPI?.db?.transferItem) {
      return { success: false, error: 'Server unavailable' };
    }

    // The server moves the stored item; the store adopts the inventory it answers with.
    try {
      const res = await window.nightosAPI.db.transferItem(char.citizenId, targetCitizenId, slotIndex, safeAmount);
      if (res.success) adoptServerInventory(char.citizenId, res.items, res.revision);
      return { success: res.success, error: res.error };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Transfer failed' };
    }
  },

  // ==========================================
  // INVENTORY ITEM & TEAM RESTRICTION HELPERS
  // ==========================================

  hasItem: (itemName: string): boolean => {
    const char = gameStore.getActiveCharacter();
    const inv = char.inventory || EMPTY_INVENTORY;
    const target = itemName.toLowerCase().trim();
    return inv.some((slot) => {
      if (!slot) return false;
      const sName = slot.name.toLowerCase();
      return sName === target || sName.includes(target);
    });
  },

  // Same rule as the backend (isPoliceJob in backend-standalone/src/middleware/auth.js):
  // exact job ids only. The server decides access; this only hides what it would refuse.
  isPolice: (): boolean => isPoliceJob(gameStore.getActiveCharacter().job),

  setJob: (job: CharacterJob | string) => {
    const char = gameStore.getActiveCharacter();
    const applyJob = (value: CharacterJob | string | undefined) => {
      state = {
        ...state,
        characters: state.characters.map((c) => (c.citizenId === char.citizenId ? { ...c, job: value } : c)),
      };
      notify();
    };
    const previousJob = char.job;
    applyJob(job);

    if (typeof window !== 'undefined' && window.nightosAPI?.db?.updateCharacter && char.citizenId) {
      // The server refuses job changes in production; keep the UI truthful.
      window.nightosAPI.db.updateCharacter(char.citizenId, { job }).then((ok) => {
        if (!ok) applyJob(previousJob);
      });
    }
  },

  /**
   * Dev menu: gives or takes one item through the staff item routes. The
   * server checks `items.grant.<category>` / `items.remove.<category>` and
   * answers with the stored inventory.
   */
  toggleInventoryItem: async (itemId: string): Promise<{ success: boolean; error?: string }> => {
    const char = gameStore.getActiveCharacter();
    if (!char.citizenId) return { success: false, error: 'No active character' };
    const held = (char.inventory || EMPTY_INVENTORY).some((slot) => slot?.name === itemId);
    const res = await adminApi.changeItems(char.citizenId, held ? 'remove' : 'grant', {
      itemId,
      amount: 1,
      reason: 'Dev menu toggle',
    });
    if (res.ok) adoptServerInventory(char.citizenId, res.data.items, res.data.revision);
    return { success: res.ok, error: res.ok ? undefined : res.error };
  },
};

// Initial identity-scoped sync is driven by App.tsx as soon as the Roblox
// log watcher (or the manual override) reports the Roblox account. A blind
// id-less query at module load would either leak every persona or hit the
// main-process guard, so it is intentionally not attempted here.

/**
 * Custom React Hook to consume the GameStore with zero-latency synchronization
 */
export function useGameStore() {
  const storeState = useSyncExternalStore(gameStore.subscribe, gameStore.getState);
  const activeCharacter =
    storeState.characters[storeState.selectedCharIndex] ||
    storeState.characters[0] ||
    BLANK_CHARACTER_TEMPLATE;

  return {
    characters: storeState.characters,
    selectedCharIndex: storeState.selectedCharIndex,
    activeCharacter,
    selectCharacter: gameStore.selectCharacter,
    createCharacter: gameStore.createCharacter,
    deleteCharacter: gameStore.deleteCharacter,
    withdrawMoney: gameStore.withdrawMoney,
    depositMoney: gameStore.depositMoney,
    transferMoney: gameStore.transferMoney,
    payFine: gameStore.payFine,
    requestValet: gameStore.requestValet,
    grantDevCash: gameStore.grantDevCash,
    refreshFines: gameStore.refreshFines,
    purchaseVehicle: gameStore.purchaseVehicle,
    updateInventorySlots: gameStore.updateInventorySlots,
    useInventoryItem: gameStore.useInventoryItem,
    hasItem: gameStore.hasItem,
    isPolice: gameStore.isPolice,
    setJob: gameStore.setJob,
    toggleInventoryItem: gameStore.toggleInventoryItem,
    syncFromMongo: gameStore.syncFromMongo,
    pinSaved: gameStore.pinSaved,
    transferInventoryItem: gameStore.transferInventoryItem,
    resetSession: gameStore.resetSession,
  };
}
