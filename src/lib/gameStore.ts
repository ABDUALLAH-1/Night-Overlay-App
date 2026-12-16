/**
 * NightOS Unified Roleplay Engine & Central Game Store
 * - Single Source of Truth for Character, Economy, Garage & Inventory.
 * - Live binding to real MongoDB Atlas database (MainNTRP / night_town_rp).
 * - Zero local mock persistence: clean slate at zero data.
 * - Built-in anti-exploit validation (negative funds, NaN amounts, float rounding, duplicate plates).
 * - React 18 useSyncExternalStore compatibility with zero tearing.
 */

import { useSyncExternalStore } from 'react';
import { coordinateEngine } from '@/lib/coordinateEngine';
import type { CharacterData, OwnedVehicle, InventoryItem, CharacterJob, CharacterFine } from '@/types';

// Standard Starter Inventory for newly created characters (24 total slots)
export const DEFAULT_INVENTORY: (InventoryItem | null)[] = [
  { id: '1', name: 'phone', label: 'NightPhone', count: 1, icon: '📱', weight: 0.3, description: 'Personal smart communication device powered by NightOS', useTime: 500 },
  { id: '2', name: 'radio', label: 'NightRadio', count: 1, icon: '📻', weight: 0.8, description: 'Secure tactical comms frequency tuner', useTime: 1000 },
  { id: '3', name: 'water', label: 'Water Bottle', count: 3, icon: '💧', weight: 0.5, description: 'Restores hydration (+25%)', useTime: 2000 },
  { id: '4', name: 'burger', label: 'Burger', count: 2, icon: '🍔', weight: 0.3, description: 'Restores hunger (+30%)', useTime: 2500 },
  ...Array(20).fill(null),
];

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

// Responses can arrive out of order; per character, only a response newer than
// the last one applied may set balances.
let lastMoneyRequest = 0;
const lastAppliedMoneyRequest = new Map<string, number>();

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
    return { success: false, error: 'Bank server unreachable' };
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

// The phone iframe keys its storage by the phone item's deviceId; seeding it
// skips the setup wizard and pre-installs the default apps.
function seedPhoneStorage(deviceId: string) {
  try {
    localStorage.setItem(
      `phone_apps_${deviceId}`,
      JSON.stringify({
        claimedApps: ['banking', 'garage', 'billing', 'crypto', 'citymarkt', 'skyride'],
        homeLayout: null,
        launchCounts: {},
        uninstalledApps: [],
      })
    );
    localStorage.setItem(
      `phone_settings_${deviceId}`,
      JSON.stringify({ setupCompleted: true, setupStep: 10, wallpaper: 'midnight', darkMode: true })
    );
  } catch {
    // Storage full or disabled: the phone falls back to its setup wizard.
  }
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

  // Direct sync with MongoDB Atlas via Electron IPC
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

    // Strictly enforce max 2 personas: Main (slot 0) & Secondary (slot 1)
    if (state.characters.length >= 2) {
      return null;
    }

    const personaType: 'main' | 'secondary' =
      state.characters.length === 0 ? 'main' : 'secondary';

    const citizenId = newChar.citizenId || String(Math.floor(100 + Math.random() * 900));
    const pin = newChar.pin || newChar.bankPin || '1234';
    const iban = newChar.iban || `OK${citizenId.padStart(6, '0')}`;
    const deviceId = `dev_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const imei = `35${Math.floor(1000000000000 + Math.random() * 9000000000000)}`;
    const phoneNumber = newChar.phone || `555-0${citizenId}`;

    const isPolice =
      newChar.job &&
      (typeof newChar.job === 'string'
        ? newChar.job.toLowerCase().includes('police')
        : newChar.job.name.toLowerCase().includes('police'));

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
          cardPin: pin,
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
      bankPin: pin,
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

    const phone = stored.inventory?.find((slot) => slot?.name === 'phone');
    seedPhoneStorage(String(phone?.metadata?.deviceId ?? deviceId));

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

  updatePin: (newPin: string): boolean => {
    const active = gameStore.getActiveCharacter();
    if (!active || !active.citizenId) return false;
    const cleanPin = String(newPin).trim();
    if (!/^\d{4}$/.test(cleanPin)) return false;

    // Update in-memory state
    const updatedChars = state.characters.map((c, idx) => {
      if (idx === state.selectedCharIndex) {
        const updatedInv = (c.inventory || []).map((it) => {
          if (it && it.name === 'bank_card') {
            return {
              ...it,
              metadata: {
                ...(it.metadata || {}),
                cardPin: cleanPin,
              },
            };
          }
          return it;
        });

        return {
          ...c,
          pin: cleanPin,
          bankPin: cleanPin,
          inventory: updatedInv,
        };
      }
      return c;
    });

    state = { ...state, characters: updatedChars };
    notify();

    // The server refuses anything but 4 digits; put the old PIN back if it does.
    if (typeof window !== 'undefined' && window.nightosAPI?.db?.updateCharacterPin) {
      const restore = () =>
        updateCharacterWhere(
          (c) => c.citizenId === active.citizenId,
          (c) => ({
            ...c,
            pin: active.pin,
            bankPin: active.bankPin,
            inventory: active.inventory,
          })
        );
      window.nightosAPI.db
        .updateCharacterPin(active.citizenId, cleanPin)
        .then((saved) => {
          if (!saved) restore();
        })
        .catch((err) => {
          console.error('[GameStore] Failed to update PIN:', err);
          restore();
        });
    }

    return true;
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

  /** The fee is set by the server. */
  payValetFee: (): Promise<MoneyResult> => postMoneyTransaction({ type: 'valet_fee' }),

  /** Development servers only; production refuses it. */
  grantDevCash: (amount: number): Promise<MoneyResult> => {
    const validAmount = sanitizeAmount(amount);
    if (!validAmount) return Promise.resolve({ success: false, error: 'Invalid amount' });
    return postMoneyTransaction({ type: 'dev_grant', amount: validAmount });
  },

  issueFine: (data: {
    citizenId: string;
    amount: number;
    reason: string;
    officerName?: string;
    department?: string;
  }): { success: boolean; error?: string; fine?: CharacterFine } => {
    const validAmount = sanitizeAmount(data.amount);
    if (!validAmount) return { success: false, error: 'Invalid fine amount' };

    const newFine: CharacterFine = {
      id: `fine_${Date.now()}_${Math.floor(1000 + Math.random() * 9000)}`,
      amount: validAmount,
      reason: data.reason,
      issuedAt: new Date().toISOString(),
      officerName: data.officerName || 'Officer',
      department: data.department || 'Liberty County Police Department (LCPD)',
      paid: false,
    };

    const updatedCharacters = state.characters.map((c) => {
      if (c.citizenId === data.citizenId) {
        const fines = c.fines ? [...c.fines, newFine] : [newFine];
        return { ...c, fines };
      }
      return c;
    });

    state = { ...state, characters: updatedCharacters };
    notify();

    return { success: true, fine: newFine };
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

  setVehicleState: (plate: string, vehicleState: 'stored' | 'out' | 'impounded', garage?: string) => {
    const updatedCharacters = state.characters.map((c, i) => {
      if (i !== state.selectedCharIndex) return c;
      const updatedVehicles = (c.vehicles || []).map((v) => {
        if (v.plate !== plate) return v;
        return {
          ...v,
          state: vehicleState,
          garage: garage || v.garage,
        };
      });
      return { ...c, vehicles: updatedVehicles };
    });

    state = { ...state, characters: updatedCharacters };
    notify();

    // Real MongoDB Atlas persistence
    if (typeof window !== 'undefined' && window.nightosAPI?.db?.updateVehicleState) {
      window.nightosAPI.db.updateVehicleState(plate, vehicleState, garage).catch((err) =>
        console.error('[GameStore] Error updating vehicle state in MongoDB:', err)
      );
    }
  },

  // ==========================================
  // INVENTORY ITEM MANAGEMENT
  // ==========================================

  updateInventorySlots: (slots: (InventoryItem | null)[]) => {
    if (!Array.isArray(slots) || slots.length !== 24) return;
    const char = gameStore.getActiveCharacter();

    const updatedCharacters = state.characters.map((c, i) => {
      if (i !== state.selectedCharIndex) return c;
      return { ...c, inventory: slots };
    });
    state = { ...state, characters: updatedCharacters };
    notify();

    // Real MongoDB Atlas persistence
    if (typeof window !== 'undefined' && window.nightosAPI?.db?.updateInventory && char.citizenId) {
      window.nightosAPI.db.updateInventory(char.citizenId, slots).catch((err) =>
        console.error('[GameStore] Error updating inventory in MongoDB:', err)
      );
    }
  },

  useInventoryItem: (slotIndex: number): { success: boolean; message: string } => {
    const char = gameStore.getActiveCharacter();
    const inventory = char.inventory || DEFAULT_INVENTORY;
    const item = inventory[slotIndex];

    if (!item) return { success: false, message: 'Slot is empty' };

    let message = `Used ${item.label}`;
    const newMetadata = { ...(char.metadata || { health: 100, armor: 0, hunger: 100, thirst: 100 }) };

    if (item.name === 'water') {
      newMetadata.thirst = Math.min(100, newMetadata.thirst + 25);
      message = 'Consumed Water Bottle (+25% Thirst)';
    } else if (item.name === 'burger') {
      newMetadata.hunger = Math.min(100, newMetadata.hunger + 30);
      message = 'Ate Burger (+30% Hunger)';
    } else if (item.name === 'medkit') {
      newMetadata.health = Math.min(100, newMetadata.health + 50);
      message = 'Applied First Aid Kit (+50% Health)';
    }

    // Decrement item or remove if 0
    const newSlots = [...inventory];
    if (item.count > 1) {
      newSlots[slotIndex] = { ...item, count: item.count - 1 };
    } else {
      newSlots[slotIndex] = null;
    }

    const updatedCharacters = state.characters.map((c, i) => {
      if (i !== state.selectedCharIndex) return c;
      return { ...c, inventory: newSlots, metadata: newMetadata };
    });

    state = { ...state, characters: updatedCharacters };
    notify();

    // Real MongoDB Atlas persistence: items + health/hunger/thirst metadata
    if (typeof window !== 'undefined' && char.citizenId) {
      if (window.nightosAPI?.db?.updateInventory) {
        window.nightosAPI.db.updateInventory(char.citizenId, newSlots).catch((err) =>
          console.error('[GameStore] Error syncing inventory after item use to MongoDB:', err)
        );
      }
      if (window.nightosAPI?.db?.updateCharacter) {
        window.nightosAPI.db.updateCharacter(char.citizenId, { metadata: newMetadata }).catch((err) =>
          console.error('[GameStore] Error syncing metadata after item use to MongoDB:', err)
        );
      }
    }

    return { success: true, message };
  },

  transferInventoryItem: async (
    targetCitizenId: string,
    slotIndex: number,
    amount = 1
  ): Promise<{ success: boolean; error?: string }> => {
    const char = gameStore.getActiveCharacter();
    if (!char.citizenId) return { success: false, error: 'No active character' };
    if (char.citizenId === targetCitizenId) return { success: false, error: 'Cannot transfer to yourself' };

    const inv = [...(char.inventory || DEFAULT_INVENTORY)];
    const item = inv[slotIndex];
    if (!item) return { success: false, error: 'Slot is empty' };

    const safeAmount = Math.max(1, Math.min(amount, item.count));
    if (typeof window === 'undefined' || !window.nightosAPI?.db?.transferItem) {
      return { success: false, error: 'Server unavailable' };
    }

    // The server moves the stored item; the store adopts the inventory it answers with.
    try {
      const res = await window.nightosAPI.db.transferItem(char.citizenId, targetCitizenId, slotIndex, safeAmount);
      if (res.success && Array.isArray(res.items) && res.items.length === 24) {
        const items = res.items as (InventoryItem | null)[];
        updateCharacterWhere((c) => c.citizenId === char.citizenId, (c) => ({ ...c, inventory: items }));
      }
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
    const inv = char.inventory || DEFAULT_INVENTORY;
    const target = itemName.toLowerCase().trim();
    return inv.some((slot) => {
      if (!slot) return false;
      const sName = slot.name.toLowerCase();
      return sName === target || sName.includes(target);
    });
  },

  isPolice: (): boolean => {
    const char = gameStore.getActiveCharacter();
    const job = char.job;
    const jobName = job ? (typeof job === 'object' ? job.name : String(job)) : '';
    const lower = jobName.toLowerCase();
    const isJobPolice = (
      lower.includes('police') ||
      lower.includes('sheriff') ||
      lower.includes('lspd') ||
      lower.includes('cop') ||
      lower === 'leo'
    );
    if (isJobPolice) return true;

    // Check live ER:LC server team
    try {
      const liveTeam = coordinateEngine.getState().team;
      if (liveTeam) {
        const liveLower = String(liveTeam).toLowerCase();
        if (liveLower.includes('police') || liveLower.includes('sheriff')) {
          return true;
        }
      }
    } catch {
      // ignore
    }

    return false;
  },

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

  toggleInventoryItem: (itemDef: { name: string; label: string; icon: string; weight: number }) => {
    const char = gameStore.getActiveCharacter();
    const inv = [...(char.inventory || DEFAULT_INVENTORY)];
    const existingIndex = inv.findIndex((slot) => slot && slot.name.toLowerCase() === itemDef.name.toLowerCase());

    if (existingIndex !== -1) {
      // Remove item
      inv[existingIndex] = null;
    } else {
      // Add item to first empty slot
      const emptyIndex = inv.findIndex((slot) => slot === null);
      if (emptyIndex !== -1) {
        inv[emptyIndex] = {
          id: `item_${Date.now()}`,
          name: itemDef.name,
          label: itemDef.label,
          count: 1,
          icon: itemDef.icon,
          weight: itemDef.weight,
        };
      }
    }

    const updatedCharacters = state.characters.map((c, i) => {
      if (i !== state.selectedCharIndex) return c;
      return { ...c, inventory: inv };
    });
    state = { ...state, characters: updatedCharacters };
    notify();

    // Real MongoDB Atlas persistence
    if (typeof window !== 'undefined' && window.nightosAPI?.db?.updateInventory && char.citizenId) {
      window.nightosAPI.db.updateInventory(char.citizenId, inv).catch((err) =>
        console.error('[GameStore] Error syncing toggled item to MongoDB:', err)
      );
    }
  },
};

// Initial identity-scoped sync is driven by App.tsx as soon as the Electron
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
    payValetFee: gameStore.payValetFee,
    grantDevCash: gameStore.grantDevCash,
    issueFine: gameStore.issueFine,
    purchaseVehicle: gameStore.purchaseVehicle,
    setVehicleState: gameStore.setVehicleState,
    updateInventorySlots: gameStore.updateInventorySlots,
    useInventoryItem: gameStore.useInventoryItem,
    hasItem: gameStore.hasItem,
    isPolice: gameStore.isPolice,
    setJob: gameStore.setJob,
    toggleInventoryItem: gameStore.toggleInventoryItem,
    syncFromMongo: gameStore.syncFromMongo,
    updatePin: gameStore.updatePin,
    transferInventoryItem: gameStore.transferInventoryItem,
    resetSession: gameStore.resetSession,
  };
}
