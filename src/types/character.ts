export interface InventoryItem {
  id: string;
  name: string;
  label: string;
  count: number;
  icon: string;
  weight: number;
  description?: string;
  useTime?: number;
  metadata?: Record<string, any>;
}

export interface OwnedVehicle {
  id: string;
  plate: string;
  model: string;
  label: string;
  price: number;
  category: string;
  color?: { r: number; g: number; b: number };
  garage: string;
  state: 'stored' | 'out' | 'impounded';
  fuel: number;
  engine: number;
  body: number;
  purchasedAt: string;
}

export interface CharacterJob {
  name: string;
  label: string;
  grade: number;
  gradeName: string;
  isDuty: boolean;
}

export interface CharacterMetadata {
  health: number;
  armor: number;
  hunger: number;
  thirst: number;
}

export interface DeviceContact {
  id: string;
  name: string;
  number: string;
  avatar?: string;
  favorite?: boolean;
}

export interface DeviceMessage {
  id: string;
  sender: string;
  recipient: string;
  text: string;
  timestamp: string;
  isSelf?: boolean;
}

export interface DeviceSettings {
  wallpaper: string;
  ringtone?: string;
  volume?: number;
  setupCompleted?: boolean;
  setupStep?: number;
  darkMode?: boolean;
  notificationsEnabled?: boolean;
  [key: string]: any;
}

export interface DeviceData {
  deviceId: string;
  imei: string;
  phoneNumber: string;
  originalOwnerCitizenId: string;
  passcode?: string;
  isLocked?: boolean;
  settings: DeviceSettings;
  apps?: {
    claimedApps?: string[];
    homeLayout?: any;
    launchCounts?: Record<string, number>;
    uninstalledApps?: string[];
  };
  contacts: DeviceContact[];
  messages: DeviceMessage[];
  notes?: Array<{ id: string; title: string; content?: string; [key: string]: any }>;
  memos?: Array<{ id: string; title: string; url?: string; [key: string]: any }>;
  updatedAt?: string | Date;
}

export interface CharacterFine {
  id: string;
  reason: string;
  amount: number;
  officerName: string;
  officerBadge?: string;
  department?: string;
  issuedAt: string;
  paid: boolean;
  paidAt?: string;
}

export interface CharacterData {
  id?: string;
  name: string;
  firstName?: string;
  lastName?: string;
  citizenId: string;
  robloxId?: string;
  iban?: string;
  /** Legacy plaintext PIN fields; the server no longer sends them. */
  pin?: string;
  bankPin?: string;
  /** The server holds a PIN hash for this character (the PIN itself never leaves the server). */
  pinSet?: boolean;
  personaType?: 'main' | 'secondary';
  dateOfBirth?: string;
  nationality?: string;
  gender?: 'male' | 'female';
  phone?: string;
  job?: string | CharacterJob;
  cash: number;
  bank: number;
  crypto?: number;
  fines?: CharacterFine[];
  inventory?: (InventoryItem | null)[];
  /** The server's inventory version this copy was read at (see persistInventory). */
  inventoryRevision?: string | null;
  vehicles?: OwnedVehicle[];
  metadata?: CharacterMetadata;
  inGame?: boolean;
  playtimeMinutes?: number;
  shirtId?: string;
  pantsId?: string;
  headId?: string;
  hairId?: string;
  acc1?: string;
  acc2?: string;
}
