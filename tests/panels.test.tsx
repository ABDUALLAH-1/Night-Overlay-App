/**
 * Panel behaviour tests: roleplay gating, open/close, close-all and
 * per-module error isolation. Run with `npm run test:panels`.
 */
import { toCrewState } from '../src/lib/phoneCrew';
import { MailIds, matchesMail, toAppMail } from '../src/lib/phoneMail';
import { darkReportReason, toDarkConversation, toDarkMessage } from '../src/lib/phoneDarkChat';
import { toSocialPost, toSocialReport } from '../src/lib/phoneSocial';
import { toAppListing, toAppMarketProfile } from '../src/lib/phoneMarket';
import { companyDirectory, toAppRequest, toAppWork } from '../src/lib/phoneCompanies';
import { MyCaseLink } from '../src/components/department/MyCaseLink';
import { requestEmergencyHelp } from '../src/modules/death';
import './helpers/dom-setup';
import assert from 'node:assert/strict';
import { toAppEvent, watchReminders } from '../src/lib/phoneApps';
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { toast } from 'sonner';
import { MODULE_MANIFEST, getModule, type ModuleId, type ModuleManifest } from '../src/modules/manifest';
import { checkModuleAccess, OVERLAY_SYSTEMS } from '../src/lib/overlaySystems';
import { runOverlaySystem, type KeybindHandlers } from '../src/hooks/useOverlayKeybinds';
import { usePanels, type PanelControls, type PanelOpenState } from '../src/modules/usePanels';
import { ModuleErrorBoundary } from '../src/modules/ModuleErrorBoundary';
import { isRearrange, sameKind } from '../src/lib/inventoryRules';
import { hasPermission, readPermissionFields, permissionStore } from '../src/lib/permissions';
import { OwnerDashboard, visibleSections, DASHBOARD_SECTIONS } from '../src/components/admin/OwnerDashboard';
import { RolesSection } from '../src/components/admin/roles/RolesSection';
import { CharacterActions } from '../src/components/admin/sections/CharacterActions';
import { BossMenu } from '../src/components/boss/BossMenu';
import { PlayerPage } from '../src/components/admin/sections/PlayerPage';
import { DepartmentsSection } from '../src/components/admin/sections/DepartmentsSection';
import { MappingsSection, describeTarget } from '../src/components/admin/sections/MappingsSection';
import { ItemsSection } from '../src/components/admin/sections/ItemsSection';
import { RoleCharacterPicker } from '../src/components/characters/RoleCharacterPicker';
import { staffColumns, jobColumns, applyToJob, canChangeKey, toggleKey, type Editor } from '../src/components/admin/roles/matrix';
import { gameStore, BLANK_CHARACTER_TEMPLATE } from '../src/lib/gameStore';
import type { InventoryItem } from '../src/types';
import { PhoneModule } from '../src/modules/phone';
import { NightPhone } from '../src/components/systems/NightPhone';
import { activePhone, choosePhone, phoneDeviceId } from '../src/lib/activePhone';
import { RadioModule } from '../src/modules/radio';
import { DevMenuModule } from '../src/modules/devMenu';
import type { ModuleContext } from '../src/modules/context';
import { CallCenter, toAppCall, toRecent } from '../src/lib/phoneCall';
import { watchInbox, toAppMessage } from '../src/lib/phoneMessages';
import { UPLOAD_PREFIX, catchUploads, fromBase64, toBase64, waveformParam } from '../src/lib/phoneMedia';

let passed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  await fn();
  passed++;
  console.log(`  ok  ${name}`);
}

// ─── Players ────────────────────────────────────────────────────────────────
type Player = { items: string[]; police: boolean };
const civilian: Player = { items: [], police: false };
const civilianWithKit: Player = { items: ['phone', 'radio', 'id_card'], police: false };
const officer: Player = { items: ['phone', 'radio', 'police_badge'], police: true };
const officerNoItems: Player = { items: [], police: true };
const access = (p: Player) => ({ hasItem: (n: string) => p.items.includes(n), isPolice: () => p.police, isEms: () => false, isDot: () => false });

// ─── Toast spy ──────────────────────────────────────────────────────────────
const toasts: string[] = [];
(toast as unknown as { error: (title: string) => void }).error = (title: string) => {
  toasts.push(title);
};

// ─── Panel state without React, same contract as usePanels ──────────────────
function fakePanels(initial: Partial<PanelOpenState> = {}): PanelControls {
  const open = Object.fromEntries(MODULE_MANIFEST.map((m) => [m.id, false])) as PanelOpenState;
  Object.assign(open, initial);
  const controls: PanelControls = {
    open,
    setter: (id) => (val) => {
      open[id] = typeof val === 'function' ? val(open[id]) : val;
    },
    closeWhere: (match) => {
      for (const m of MODULE_MANIFEST) if (match(m)) open[m.id] = false;
    },
    anyOpen: (match) => MODULE_MANIFEST.some((m) => open[m.id] && match(m)),
  };
  return controls;
}

function handlers(player: Player, panels: PanelControls, over: Partial<KeybindHandlers> = {}): KeybindHandlers & { released: number } {
  const h = {
    appState: 'IN_GAME' as const,
    ...access(player),
    nearbyInteractive: null,
    panels,
    interactive: true,
    interactionIdle: false,
    requestInteraction: () => {},
    releaseInteraction: () => {
      h.released++;
    },
    released: 0,
    ...over,
  };
  return h;
}
const t = (key: string) => key;

// ─── Gating ─────────────────────────────────────────────────────────────────
await test('civilians are refused police modules, with the police toast', () => {
  for (const id of ['policeHub', 'mdt', 'badge'] as ModuleId[]) {
    const denied = checkModuleAccess(getModule(id), access(civilianWithKit));
    assert.ok(denied, `${id} opened for a civilian`);
    assert.equal(denied!.description, getModule(id).denied!.police!.description);
  }
});

await test('the department key opens the EMS hub for EMS and nothing else does', () => {
  const ems = { hasItem: () => false, isPolice: () => false, isEms: () => true, isDot: () => false };
  assert.equal(checkModuleAccess(getModule('emsHub'), ems), null);
  assert.ok(checkModuleAccess(getModule('mdt'), ems));
  assert.ok(checkModuleAccess(getModule('emsHub'), access(officer)));
});

await test('the department key opens the DOT MDT for DOT only', () => {
  const dot = { hasItem: () => false, isPolice: () => false, isEms: () => false, isDot: () => true };
  assert.equal(checkModuleAccess(getModule('dotMdt'), dot), null);
  assert.ok(checkModuleAccess(getModule('mdt'), dot) && checkModuleAccess(getModule('emsHub'), dot));
  assert.ok(checkModuleAccess(getModule('dotMdt'), access(officer)));
});

await test('the department key falls back to the court laptop, which anyone may open', () => {
  assert.equal(checkModuleAccess(getModule('courtLaptop'), access(civilian)), null);
  const order = OVERLAY_SYSTEMS.filter((s) => s.action === 'mdt').map((s) => s.id);
  assert.equal(order.at(-1), 'courtLaptop');
});

await test('a job screen links to the court only for an accused character', async () => {
  const realFetch = globalThis.fetch;
  let accused = false;
  globalThis.fetch = (async () => new Response(JSON.stringify({ success: true, cases: [{ id: 'c', isDefendant: accused }] }))) as typeof fetch;
  let opened = 0;
  const box = document.createElement('div');
  document.body.appendChild(box);
  const r = createRoot(box);
  try {
    for (const [citizenId, value] of [['801', false], ['802', true]] as const) {
      accused = value;
      await act(async () => r.render(<MyCaseLink citizenId={citizenId} onOpen={() => opened++} />));
      await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
      assert.equal(Boolean(box.querySelector('button')), value);
    }
    await act(async () => box.querySelector('button')!.dispatchEvent(new window.MouseEvent('click', { bubbles: true })));
    assert.equal(opened, 1);
  } finally {
    globalThis.fetch = realFetch;
    await act(async () => r.unmount());
  }
});

await test('police may open police modules; the badge still needs the badge item', () => {
  assert.equal(checkModuleAccess(getModule('mdt'), access(officerNoItems)), null);
  assert.equal(checkModuleAccess(getModule('policeHub'), access(officerNoItems)), null);
  assert.equal(checkModuleAccess(getModule('badge'), access(officer)), null);
  const denied = checkModuleAccess(getModule('badge'), access(officerNoItems));
  assert.equal(denied?.description, 'systems.no_badge');
});

await test('phone and radio need the item, for everyone', () => {
  assert.equal(checkModuleAccess(getModule('phone'), access(civilian))?.description, 'systems.no_phone');
  assert.equal(checkModuleAccess(getModule('radio'), access(officerNoItems))?.description, 'systems.no_radio');
  assert.equal(checkModuleAccess(getModule('phone'), access(civilianWithKit)), null);
});

await test('ungated modules open for anyone', () => {
  for (const m of MODULE_MANIFEST as readonly ModuleManifest[]) {
    if (!m.requires) assert.equal(checkModuleAccess(m, access(civilian)), null, m.id);
  }
});

// ─── Keybinds: open, close, refuse ──────────────────────────────────────────
await test('a keybind toggles its module open and closed', () => {
  const panels = fakePanels();
  const h = handlers(officer, panels);
  assert.ok(runOverlaySystem('mdt', h, t));
  assert.equal(panels.open.mdt, true);
  runOverlaySystem('mdt', h, t);
  assert.equal(panels.open.mdt, false);
  runOverlaySystem('inventory', h, t);
  assert.equal(panels.open.inventory, true);
});

await test('the department key opens the court laptop for a civilian', () => {
  const panels = fakePanels();
  runOverlaySystem('mdt', handlers(civilian, panels), t);
  assert.equal(panels.open.mdt, false);
  assert.equal(panels.open.courtLaptop, true);
});

await test('a refused keybind leaves the module closed and shows one toast', () => {
  const panels = fakePanels();
  toasts.length = 0;
  runOverlaySystem('policeHub', handlers(civilian, panels), t);
  runOverlaySystem('phone', handlers(civilian, panels), t);
  assert.equal(panels.open.policeHub, false);
  assert.equal(panels.open.phone, false);
  assert.deepEqual(toasts, ['systems.access_denied', 'systems.inventory_title']);
});

await test('keybinds do nothing before entering town (except settings)', () => {
  const panels = fakePanels();
  const h = handlers(officer, panels, { appState: 'SELECT_CHARACTER' });
  assert.equal(runOverlaySystem('mdt', h, t), false);
  assert.equal(panels.open.mdt, false);
  runOverlaySystem('settings', h, t);
  assert.equal(panels.open.settings, true);
  assert.equal(panels.open.pauseMenu, false);
});

await test('Escape opens the pause menu in town, or leaves interaction when idle', () => {
  const panels = fakePanels();
  runOverlaySystem('settings', handlers(officer, panels), t);
  assert.equal(panels.open.pauseMenu, true);
  const idle = handlers(officer, fakePanels(), { interactionIdle: true });
  runOverlaySystem('settings', idle, t);
  assert.equal(idle.released, 1);
  assert.equal(idle.panels.open.pauseMenu, false);
});

await test('[E] opens only the ATM or dealer the player stands at', () => {
  const panels = fakePanels();
  assert.equal(runOverlaySystem('interact', handlers(civilian, panels), t), false);
  runOverlaySystem('interact', handlers(civilian, panels, { nearbyInteractive: { type: 'atm' } as never }), t);
  assert.equal(panels.open.atm, true);
  assert.equal(panels.open.vehicleShop, false);
});

// ─── Close-all ──────────────────────────────────────────────────────────────
await test('close-all closes every closeWithAll module and releases input, but not death or dev tools', () => {
  const all = Object.fromEntries(MODULE_MANIFEST.map((m) => [m.id, true])) as PanelOpenState;
  const panels = fakePanels(all);
  const h = handlers(officer, panels);
  runOverlaySystem('closeActive', h, t);
  assert.equal(h.released, 1);
  for (const m of MODULE_MANIFEST as readonly ModuleManifest[]) {
    assert.equal(panels.open[m.id as ModuleId], !m.closeWithAll, `${m.id} after close-all`);
  }
  assert.equal(panels.open.death, true);
  assert.equal(panels.open.devMenu, true);
});

await test('the interact-mode key closes everything when giving input back', () => {
  const panels = fakePanels({ inventory: true, mdt: true });
  const h = handlers(officer, panels);
  runOverlaySystem('interactMode', h, t);
  assert.equal(panels.open.inventory, false);
  assert.equal(panels.open.mdt, false);
  assert.equal(h.released, 1);
});

// ─── React: usePanels and the error boundary ───────────────────────────────
const container = document.createElement('div');
document.body.appendChild(container);
const root = createRoot(container);

await test('usePanels: setters are stable, closeWhere and anyOpen follow the manifest flags', async () => {
  let panels!: PanelControls;
  const seen = new Set<unknown>();
  function Harness() {
    panels = usePanels();
    seen.add(panels.setter('phone'));
    return null;
  }
  await act(async () => root.render(<Harness />));
  await act(async () => {
    panels.setter('mdt')(true);
    panels.setter('phone')((prev) => !prev);
    panels.setter('death')(true);
  });
  assert.equal(panels.open.mdt && panels.open.phone && panels.open.death, true);
  assert.equal(seen.size, 1, 'setter identity changed between renders');
  assert.equal(panels.anyOpen((m) => Boolean(m.takesInput)), true);
  await act(async () => panels.closeWhere((m) => Boolean(m.closeOnSignOut)));
  assert.equal(panels.open.mdt, false);
  assert.equal(panels.open.phone, false);
  assert.equal(panels.open.death, true, 'sign-out must not clear the death screen');
  assert.equal(panels.anyOpen((m) => Boolean(m.takesInput)), false);
});

await test('a crashing module shows its own notice; the others keep rendering; reopening recovers', async () => {
  const realError = console.error;
  console.error = () => {};
  let crash = true;
  let closed = 0;
  function Boom() {
    if (crash) throw new Error('boom');
    return <div id="mdt-ok">mdt</div>;
  }
  const view = (open: boolean) => (
    <>
      <ModuleErrorBoundary moduleId="mdt" title="MDT" failedText="failed" closeText="Close" resetKey={open} onClose={() => closed++}>
        <Boom />
      </ModuleErrorBoundary>
      <ModuleErrorBoundary moduleId="phone" title="Phone" failedText="failed" closeText="Close" resetKey={false} onClose={() => {}}>
        <div id="phone-ok">phone</div>
      </ModuleErrorBoundary>
    </>
  );
  try {
    await act(async () => root.render(view(true)));
    assert.ok(document.getElementById('phone-ok'), 'a sibling module disappeared');
    assert.ok(!document.getElementById('mdt-ok'));
    assert.match(container.textContent ?? '', /MDT/);
    const button = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Close')!;
    await act(async () => button.dispatchEvent(new window.MouseEvent('click', { bubbles: true })));
    assert.equal(closed, 1, 'Close did not close the module');
    crash = false;
    await act(async () => root.render(view(false)));
    await act(async () => root.render(view(true)));
    assert.ok(document.getElementById('mdt-ok'), 'reopening did not recover');
  } finally {
    console.error = realError;
  }
});

await act(async () => root.unmount());

// ─── Inventory: rearrange only (roles & permissions, finding A1) ───────────
const item = (name: string, count: number, metadata?: Record<string, unknown>): InventoryItem => ({
  id: name, name, label: name, count, icon: '', weight: 0.1, ...(metadata ? { metadata } : {}),
});
const slots = (...items: (InventoryItem | null)[]) => [...items, ...Array(24 - items.length).fill(null)];

await test('inventory rule: moves, swaps, splits and merges are rearranges', () => {
  const before = slots(item('water', 3), item('phone', 1));
  assert.ok(isRearrange(before, slots(null, item('phone', 1), item('water', 3))), 'move');
  assert.ok(isRearrange(before, slots(item('water', 1), item('phone', 1), item('water', 2))), 'split');
  assert.ok(isRearrange(slots(item('water', 1), item('water', 2)), slots(item('water', 3))), 'merge');
});

await test('inventory rule: adding, removing, recounting or editing metadata is not', () => {
  const before = slots(item('water', 3), item('phone', 1));
  assert.ok(!isRearrange(before, slots(item('water', 3), item('phone', 1), item('police_badge', 1))), 'added an item');
  assert.ok(!isRearrange(before, slots(item('water', 3))), 'removed an item');
  assert.ok(!isRearrange(before, slots(item('water', 9), item('phone', 1))), 'more of an item');
  assert.ok(!isRearrange(slots(item('id', 1, { name: 'A' })), slots(item('id', 1, { name: 'B' }))), 'metadata');
  assert.ok(!sameKind(item('id', 1, { name: 'A' }), item('id', 1, { name: 'B' })), 'different metadata never merge');
});

type SaveAnswer = Awaited<ReturnType<NonNullable<NonNullable<typeof window.nightosAPI>['db']>['updateInventory']>>;
const saves: unknown[][] = [];
let saveAnswer: SaveAnswer = { success: true };
const refusals: string[] = [];
window.addEventListener('night:inventory-refused', (e) => refusals.push((e as CustomEvent).detail.reason));
const flush = () => new Promise((r) => setTimeout(r, 0));

function loadCharacter(inventory: (InventoryItem | null)[]) {
  (window as unknown as { nightosAPI: unknown }).nightosAPI = {
    db: {
      updateInventory: async (_id: string, items: unknown[]) => {
        saves.push(items);
        return saveAnswer;
      },
    },
  };
  gameStore.setCharactersFromServer([{ ...BLANK_CHARACTER_TEMPLATE, citizenId: 'C1', inventory }]);
  gameStore.selectCharacter(0);
  saves.length = 0;
  refusals.length = 0;
}

await test('inventory store: a change that is not a rearrange is never sent', async () => {
  loadCharacter(slots(item('water', 3)));
  const ok = gameStore.updateInventorySlots(slots(item('water', 3), item('police_badge', 1)));
  await flush();
  assert.equal(ok, false);
  assert.equal(saves.length, 0, 'a forged item reached the server');
  assert.equal(gameStore.getActiveCharacter().inventory?.[1], null);
});

await test('inventory store: a refused save puts back what the server holds and tells the panel', async () => {
  loadCharacter(slots(item('water', 3)));
  saveAnswer = { success: false, refused: true, error: 'inventory_items_changed' };
  assert.equal(gameStore.updateInventorySlots(slots(null, item('water', 3))), true);
  assert.equal(gameStore.getActiveCharacter().inventory?.[1]?.name, 'water', 'the move shows at once');
  await flush();
  assert.equal(saves.length, 1);
  assert.equal(gameStore.getActiveCharacter().inventory?.[0]?.name, 'water', 'not reverted to the server copy');
  assert.deepEqual(refusals, ['inventory_items_changed']);
  saveAnswer = { success: true };
});

// ─── Permissions (roles & permissions, section 6) ──────────────────────────
await test('permission keys: exact, domain wildcard and * match; nothing else does', () => {
  assert.ok(hasPermission(['admin.dashboard'], 'admin.dashboard'));
  assert.ok(hasPermission(['admin.*'], 'admin.players.view'));
  assert.ok(hasPermission(['items.grant.*'], 'items.grant.medical'));
  assert.ok(hasPermission(['*'], 'money.adjust'));
  assert.ok(!hasPermission(['admin.players'], 'admin.players.view'), 'a prefix without * is not a wildcard');
  assert.ok(!hasPermission(['admin.dashboard'], 'admin.ban'));
  assert.ok(!hasPermission(['police.*'], 'mdt.read'));
  assert.ok(!hasPermission([], 'admin.dashboard'));
});

await test('permission keys: an explicit deny always wins, wildcards included', () => {
  assert.ok(!hasPermission(['police.*', 'mdt.read'], 'police.powers', ['police.*']), 'suspended officer');
  assert.ok(hasPermission(['police.*', 'mdt.read'], 'mdt.read', ['police.*']));
  assert.ok(!hasPermission(['*'], 'admin.ban', ['admin.*']), 'staff on vacation');
});

await test('account answer: permission fields are read safely', () => {
  const read = readPermissionFields({
    permissions: ['admin.dashboard', 3, ''],
    deny: ['police.*'],
    records: { pdWarn: 1, bad: 'x' },
    staffRank: { rankId: 'admin', label: 'Admin', level: 60 },
  });
  assert.deepEqual(read.permissions, ['admin.dashboard']);
  assert.deepEqual(read.deny, ['police.*']);
  assert.deepEqual(read.records, { pdWarn: 1 });
  assert.equal(read.staffRank?.level, 60);
  assert.deepEqual(readPermissionFields(undefined).permissions, []);
});

await test('a module that needs a permission key is refused without it, with its toast', () => {
  const staffOnly: ModuleManifest = {
    id: 'x', kind: 'page', title: 'modules.settings',
    requires: { permission: 'admin.dashboard' },
    denied: { permission: { title: 'systems.access_denied', description: 'systems.mdt_only' } },
  };
  const base = { hasItem: () => true, isPolice: () => true };
  assert.deepEqual(checkModuleAccess(staffOnly, base)?.title, 'systems.access_denied', 'no keys at all');
  assert.ok(checkModuleAccess(staffOnly, { ...base, can: (k) => hasPermission(['police.*'], k) }));
  assert.equal(checkModuleAccess(staffOnly, { ...base, can: (k) => hasPermission(['admin.*'], k) }), null);
});

// ─── Staff dashboard ─────────────────────────────────────────────────────────
await test('dashboard: each rank sees only the sections its keys allow', () => {
  const ids = (keys: string[], deny: string[] = []) => visibleSections((k) => hasPermission(keys, k, deny)).map((x) => x.id);
  assert.deepEqual(ids([]), []);
  assert.deepEqual(ids(['admin.dashboard']), ['overview'], 'trial / support');
  assert.deepEqual(ids(['admin.dashboard', 'admin.players.view']), ['overview', 'staff', 'citizens'], 'moderator');
  assert.deepEqual(ids(['*']), DASHBOARD_SECTIONS.map((x) => x.id), 'owner sees everything');
  assert.deepEqual(ids(['*'], ['admin.*']), [], 'staff on vacation');
});

await test('dashboard: the module needs admin.dashboard; a player gets the staff-only toast', () => {
  const dash = getModule('adminDashboard');
  const player = { hasItem: () => true, isPolice: () => true, can: () => false };
  assert.equal(checkModuleAccess(dash, player)?.description, 'admin.not_allowed');
  assert.equal(checkModuleAccess(dash, { ...player, can: (k: string) => hasPermission(['admin.dashboard'], k) }), null);
});

await test('dashboard: overview renders the server numbers; a refusal shows a retry, not a crash', async () => {
  permissionStore.setFromAccount({ permissions: ['admin.dashboard'], staffRank: { rankId: 'trial', label: 'Trial', level: 10 } });
  const realFetch = globalThis.fetch;
  let answer: { status: number; body: unknown } = {
    status: 200,
    body: {
      success: true,
      overview: { accounts: 140, characters: 210, staff: { admin: 4, player: 130 }, jobs: { police: 12, unemployed: 90 }, gangs: { familia: 5 } },
    },
  };
  const catalogue = {
    success: true,
    keys: [],
    staffRanks: [{ rankId: 'admin', label: 'Admin', level: 60 }, { rankId: 'player', label: 'Player', level: 0 }],
    jobs: [{ jobId: 'police', label: 'LSPD' }],
    gangs: [{ gangId: 'familia', label: 'Familia' }],
  };
  globalThis.fetch = (async (input: RequestInfo | URL) =>
    String(input).endsWith('/api/admin/permissions')
      ? new Response(JSON.stringify(catalogue))
      : new Response(JSON.stringify(answer.body), { status: answer.status })) as typeof fetch;
  const box = document.createElement('div');
  document.body.appendChild(box);
  const dashRoot = createRoot(box);
  try {
    await act(async () => dashRoot.render(<OwnerDashboard isOpen onClose={() => {}} />));
    await act(async () => new Promise((r) => setTimeout(r, 10)));
    const text = box.textContent ?? '';
    for (const expected of ['140', '210', 'LSPD', 'Familia', 'Admin · 4']) assert.ok(text.includes(expected), `missing ${expected}`);
    assert.ok(!text.includes('unemployed'), 'civilians are not a department');
    assert.ok(!text.includes('Audit'), 'a trial member saw the audit log');

    answer = { status: 403, body: { success: false, error: 'forbidden' } };
    await act(async () => dashRoot.render(<OwnerDashboard isOpen={false} onClose={() => {}} />));
    await act(async () => dashRoot.render(<OwnerDashboard isOpen onClose={() => {}} />));
    await act(async () => new Promise((r) => setTimeout(r, 10)));
    assert.ok([...box.querySelectorAll('button')].some((b) => /retry|again/i.test(b.textContent ?? '')), 'no retry after a refusal');
  } finally {
    globalThis.fetch = realFetch;
    await act(async () => dashRoot.unmount());
    permissionStore.clear();
  }
});

// ─── Roles & permissions page ───────────────────────────────────────────────
const RANKS = [
  { rankId: 'owner', label: 'Owner', level: 100, permissions: ['*'] },
  { rankId: 'head_management', label: 'Head Management', level: 90, permissions: ['admin.roles.edit', 'money.adjust'] },
  { rankId: 'admin', label: 'Admin', level: 60, permissions: ['admin.warn'] },
  { rankId: 'helper', label: 'Helper', level: 30, permissions: ['admin.dashboard'] },
];

await test('roles matrix: ranks inherit from below; the Owner column and ranks at or above mine are locked', () => {
  const head: Editor = { level: 90, all: false, can: (k) => hasPermission(['admin.roles.edit', 'money.adjust', 'admin.warn', 'admin.dashboard'], k) };
  const cols = staffColumns(RANKS, head);
  assert.deepEqual(cols.map((c) => c.id), ['helper', 'admin', 'head_management', 'owner'], 'lowest first');
  const admin = cols.find((c) => c.id === 'admin')!;
  assert.ok(admin.inherited?.has('admin.dashboard') && !admin.keys.has('admin.dashboard'), 'helper keys show as inherited');
  assert.equal(cols.find((c) => c.id === 'owner')!.locked, true);
  assert.equal(cols.find((c) => c.id === 'head_management')!.locked, true, 'my own rank');
  assert.equal(admin.locked, false);
  assert.ok(!canChangeKey(head, 'admin.ban'), 'cannot grant a key I do not hold');
  assert.ok(canChangeKey(head, 'money.adjust'));
  const owner: Editor = { level: 100, all: true, can: () => true };
  const ownerCols = staffColumns(RANKS, owner);
  assert.equal(ownerCols.find((c) => c.id === 'head_management')!.locked, false, 'the Owner edits every rank');
  assert.equal(ownerCols.find((c) => c.id === 'owner')!.locked, true, 'but never its own *');
});

await test('roles matrix: job grades, units and leads map back to the job when saved', () => {
  const job = {
    jobId: 'police', label: 'LSPD',
    grades: [{ grade: 0, id: 'cadet', label: 'Cadet', permissions: ['mdt.read'] }, { grade: 1, id: 'officer', label: 'Officer', permissions: [] }],
    units: [{ unitId: 'swat', label: 'SWAT', permissions: [], leadPermissions: [] }],
  };
  const owner: Editor = { level: 100, all: true, can: () => true };
  assert.deepEqual(jobColumns(job, owner).map((c) => c.id), ['grade:cadet', 'grade:officer', 'unit:swat', 'lead:swat']);
  const next = applyToJob(applyToJob(job, 'grade:officer', ['mdt.read', 'mdt.write']), 'lead:swat', ['items.grant.swat_equipment']);
  assert.deepEqual(next.grades[1].permissions, ['mdt.read', 'mdt.write']);
  assert.deepEqual(next.units[0].leadPermissions, ['items.grant.swat_equipment']);
  assert.deepEqual(next.grades[0].permissions, ['mdt.read'], 'other grades untouched');
  assert.deepEqual(toggleKey(new Set(['b']), 'a'), ['a', 'b']);
});

await test('roles page: the Owner ticks a key for a rank and saves it with a reason', async () => {
  permissionStore.setFromAccount({ permissions: ['*'], staffRank: { rankId: 'owner', label: 'Owner', level: 100 } });
  const realFetch = globalThis.fetch;
  const puts: { url: string; body: unknown }[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (init?.method === 'PUT') {
      puts.push({ url, body: JSON.parse(String(init.body)) });
      return new Response(JSON.stringify({ success: true }));
    }
    if (url.endsWith('/api/admin/permissions')) {
      return new Response(
        JSON.stringify({ success: true, keys: ['admin.kick', 'items.grant.weapon'], staffRanks: RANKS, jobs: [], gangs: [], me: { rankId: 'owner', level: 100, owner: true } })
      );
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;
  const box = document.createElement('div');
  document.body.appendChild(box);
  const r = createRoot(box);
  try {
    await act(async () => r.render(<RolesSection />));
    await act(async () => new Promise((res) => setTimeout(res, 10)));
    const cell = box.querySelector('[aria-label="admin.kick · Admin"]') as HTMLButtonElement;
    assert.ok(cell && !cell.disabled, 'the Admin column is editable for the Owner');
    assert.equal(cell.getAttribute('aria-checked'), 'false');
    await act(async () => cell.dispatchEvent(new window.MouseEvent('click', { bubbles: true })));
    assert.equal(cell.getAttribute('aria-checked'), 'true');
    const ownerCell = box.querySelector('[aria-label="admin.kick · Owner"]') as HTMLButtonElement;
    assert.ok(ownerCell.disabled, 'the Owner column is locked');
    assert.ok(box.querySelector('[aria-label="items.grant.weapon · Admin"]'), 'a key only the server lists still gets a row');

    const save = [...box.querySelectorAll('button')].find((b) => b.textContent === 'Save changes') as HTMLButtonElement;
    assert.ok(save.disabled, 'Save needs a reason');
    const input = box.querySelector('input') as HTMLInputElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
      setter.call(input, 'Admins may kick from now on');
      input.dispatchEvent(new window.Event('input', { bubbles: true }));
    });
    assert.equal(save.disabled, false, 'Save stays disabled after a reason');
    await act(async () => save.closest('form')!.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })));
    await act(async () => new Promise((res) => setTimeout(res, 10)));
    assert.equal(puts.length, 1, 'one rank changed, one save');
    assert.match(puts[0].url, /\/api\/admin\/staff-ranks\/admin$/);
    assert.deepEqual(puts[0].body, { permissions: ['admin.kick', 'admin.warn'], reason: 'Admins may kick from now on' });
  } finally {
    globalThis.fetch = realFetch;
    await act(async () => r.unmount());
    permissionStore.clear();
  }
});

// ─── Player page (Backend PR 31 shapes) ─────────────────────────────────────
await test('player page: reads PR 31 shapes, bans in days, adjusts money with a reason', async () => {
  permissionStore.setFromAccount({ permissions: ['*'], staffRank: { rankId: 'owner', label: 'Owner', level: 100 } });
  const realFetch = globalThis.fetch;
  const posts: { url: string; body: unknown }[] = [];
  const player = {
    accountId: 'acc1', robloxId: '42', username: 'sam', displayName: 'Sam',
    discord: { id: '9', username: 'sam#1' }, staffRank: 'admin', status: 'active', ban: null,
    warnings: [{ id: 'w1', reason: 'RDM', by: 'acc0', at: '2026-12-18T10:00:00Z' }],
    notes: [{ id: 'n1', text: 'Good player', by: 'acc0', at: '2026-12-18T10:00:00Z' }],
    characters: [{ citizenId: '1001', name: 'Sam Cole', job: { name: 'police', label: 'LSPD', grade: 1, gradeName: 'Officer', units: [{ unitId: 'swat', lead: true }], source: 'discord' }, gang: null, cash: 50, bank: 900 }],
    history: [{ action: 'player_warn', actor: { type: 'account', accountId: 'acc0' }, reason: 'RDM', createdAt: '2026-12-18T10:00:00Z' }],
  };
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (init?.method === 'POST') {
      posts.push({ url, body: JSON.parse(String(init.body)) });
      return new Response(JSON.stringify({ success: true, player, cash: 50, bank: 1000 }));
    }
    if (url.endsWith('/api/admin/permissions')) {
      return new Response(JSON.stringify({ success: true, keys: [], staffRanks: RANKS, jobs: [{ jobId: 'police', label: 'LSPD', grades: [{ grade: 1, id: 'officer', label: 'Officer' }] }], gangs: [], me: { level: 100, owner: true } }));
    }
    if (url.endsWith('/api/admin/players/acc1')) return new Response(JSON.stringify({ success: true, player }));
    return new Response('{}', { status: 404 });
  }) as typeof fetch;
  const setValue = async (el: HTMLInputElement, value: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!.call(el, value);
      el.dispatchEvent(new window.Event('input', { bubbles: true }));
    });
  const click = async (label: string) => {
    const b = [...box.querySelectorAll('button')].find((x) => x.textContent?.trim() === label) as HTMLButtonElement;
    assert.ok(b, `no ${label} button`);
    await act(async () => b.dispatchEvent(new window.MouseEvent('click', { bubbles: true })));
  };
  const submit = async () => {
    const form = [...box.querySelectorAll('form')].pop()!;
    await act(async () => form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })));
    await act(async () => new Promise((res) => setTimeout(res, 10)));
  };
  const box = document.createElement('div');
  document.body.appendChild(box);
  const r = createRoot(box);
  try {
    await act(async () => r.render(<PlayerPage accountId="acc1" onBack={() => {}} />));
    await act(async () => new Promise((res) => setTimeout(res, 10)));
    const text = box.textContent ?? '';
    for (const expected of ['Sam', 'Admin', 'sam#1', 'Warnings: 1', 'LSPD · Officer', 'swat ★', 'From Discord', 'Good player', 'player_warn', 'acc0']) {
      assert.ok(text.includes(expected), `missing ${expected}`);
    }

    await click('Ban');
    const [reason, days] = [...box.querySelectorAll('form input')] as HTMLInputElement[];
    await setValue(reason, 'Cheating');
    await setValue(days, '7');
    await submit();
    assert.deepEqual(posts.pop(), { url: '/api/admin/players/acc1/ban', body: { reason: 'Cheating', days: 7 } });

    await click('Adjust money');
    const [amount, why] = [...[...box.querySelectorAll('form')].pop()!.querySelectorAll('input')] as HTMLInputElement[];
    await setValue(amount, '-100');
    await setValue(why, 'Refund mistake');
    await submit();
    assert.deepEqual(posts.pop(), { url: '/api/admin/characters/1001/money', body: { account: 'bank', amount: -100, reason: 'Refund mistake' } });
  } finally {
    globalThis.fetch = realFetch;
    await act(async () => r.unmount());
    permissionStore.clear();
  }
});

// ─── Discord job → character picker ─────────────────────────────────────────
await test('job picker: lists Discord-given jobs and moves one to the chosen character', async () => {
  assert.deepEqual(readPermissionFields({ discordJobs: { police: 1, bad: 'x' }, roleCharacters: { 'job:police': '1001', n: 3 } }).discordJobs, { police: 1 });
  permissionStore.setFromAccount({ permissions: [], discordJobs: { police: 1 }, discordGangs: {}, roleCharacters: { 'job:police': '1001' } });
  const realFetch = globalThis.fetch;
  const puts: unknown[] = [];
  let synced = '';
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === 'PUT' && String(input) === '/api/me/job-character') {
      puts.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify({ success: true, character: {} }));
    }
    return new Response(JSON.stringify({ success: true, account: { discordJobs: { police: 1 }, roleCharacters: { 'job:police': '1002' } } }));
  }) as typeof fetch;
  const characters = [
    { ...BLANK_CHARACTER_TEMPLATE, citizenId: '1001', name: 'Sam Cole', job: { name: 'police', label: 'LSPD', grade: 1, gradeName: 'Officer', isDuty: false } },
    { ...BLANK_CHARACTER_TEMPLATE, citizenId: '1002', name: 'Max Ray' },
  ];
  const box = document.createElement('div');
  document.body.appendChild(box);
  const r = createRoot(box);
  try {
    await act(async () => r.render(<RoleCharacterPicker characters={characters} robloxId="42" onChanged={(id) => { synced = id; }} />));
    const select = box.querySelector('select[aria-label="LSPD"]') as HTMLSelectElement;
    assert.ok(select, 'without discordGroups the job shows with the name a character holds it under');
    await act(async () => permissionStore.setFromAccount({ discordJobs: { police: 1 }, roleCharacters: { 'job:police': '1001' }, discordGroups: [{ kind: 'job', id: 'police', label: 'Los Santos PD', grade: 1, gradeLabel: 'Officer' }, { kind: 'x', id: 'y' }] }));
    await act(async () => new Promise((res) => setTimeout(res, 10)));
    assert.equal(permissionStore.get().discordGroups.length, 1, 'a bad group entry is dropped');
    assert.ok(box.querySelector('select[aria-label="Los Santos PD · Officer"]'), 'discordGroups names the job and grade');
    assert.equal(select.value, '1001');
    await act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value')!.set!.call(select, '1002');
      select.dispatchEvent(new window.Event('change', { bubbles: true }));
    });
    await act(async () => new Promise((res) => setTimeout(res, 10)));
    assert.deepEqual(puts, [{ kind: 'job', id: 'police', citizenId: '1002' }]);
    assert.equal(synced, '42', 'characters reload after the move');
    assert.equal(permissionStore.get().roleCharacters['job:police'], '1002', 'the account answer is read again');
  } finally {
    globalThis.fetch = realFetch;
    await act(async () => r.unmount());
    permissionStore.clear();
  }
  const empty = document.createElement('div');
  const r2 = createRoot(empty);
  await act(async () => r2.render(<RoleCharacterPicker characters={[]} />));
  assert.equal(empty.innerHTML, '', 'nothing shows without a Discord job');
  await act(async () => r2.unmount());
});

// ─── Departments roster ─────────────────────────────────────────────────────
await test('departments: law-enforcement staff see police jobs only and set a grade with a reason', async () => {
  assert.ok(visibleSections((k) => k === 'admin.dashboard' || k === 'jobs.assign.law_enforcement').some((x) => x.id === 'departments'));
  permissionStore.setFromAccount({ permissions: ['admin.dashboard', 'jobs.assign.law_enforcement'] });
  const realFetch = globalThis.fetch;
  const posts: { url: string; body: unknown }[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (init?.method === 'POST') {
      posts.push({ url, body: JSON.parse(String(init.body)) });
      return new Response(JSON.stringify({ success: false, error: 'discord_floor' }), { status: 403 });
    }
    if (url.endsWith('/api/admin/permissions')) {
      return new Response(JSON.stringify({ success: true, keys: [], staffRanks: [], gangs: [], jobs: [
        { jobId: 'police', label: 'LSPD', category: 'police', grades: [{ grade: 0, id: 'cadet', label: 'Cadet' }, { grade: 1, id: 'officer', label: 'Officer' }] },
        { jobId: 'mechanic', label: 'Mechanic', category: 'civil', grades: [] },
      ] }));
    }
    if (url.endsWith('/api/jobs/police/members')) {
      return new Response(JSON.stringify({ success: true, job: { jobId: 'police', grades: [{ grade: 0, id: 'cadet', label: 'Cadet' }, { grade: 1, id: 'officer', label: 'Officer' }] }, items: [{ citizenId: '1001', name: 'Sam Cole', job: { name: 'police', grade: 1, gradeName: 'Officer', units: [], source: 'app' } }] }));
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;
  const box = document.createElement('div');
  document.body.appendChild(box);
  const r = createRoot(box);
  const setValue = async (el: HTMLInputElement | HTMLSelectElement, value: string) =>
    act(async () => {
      const proto = el instanceof window.HTMLSelectElement ? window.HTMLSelectElement.prototype : window.HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
      el.dispatchEvent(new window.Event(el instanceof window.HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
    });
  try {
    await act(async () => r.render(<DepartmentsSection />));
    await act(async () => new Promise((res) => setTimeout(res, 10)));
    const text = box.textContent ?? '';
    assert.ok(text.includes('Sam Cole') && text.includes('Officer'), 'roster shows');
    assert.ok(!text.includes('Mechanic'), 'a non-police job is hidden');
    const [cid, reason] = [...box.querySelectorAll('form input')] as HTMLInputElement[];
    await setValue(cid, '1002');
    await setValue(box.querySelector('form select') as HTMLSelectElement, 'fire');
    await setValue(reason, 'Left the department');
    await act(async () => box.querySelector('form')!.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })));
    await act(async () => new Promise((res) => setTimeout(res, 10)));
    assert.deepEqual(posts, [{ url: '/api/jobs/police/members/1002', body: { grade: null, reason: 'Left the department' } }]);
    assert.ok((box.textContent ?? '').includes('Discord role'), 'the Discord floor refusal is explained');
  } finally {
    globalThis.fetch = realFetch;
    await act(async () => r.unmount());
    permissionStore.clear();
  }
});

// ─── Discord mapping and items ──────────────────────────────────────────────
const fill = async (el: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement, value: string) =>
  act(async () => {
    const proto =
      el instanceof window.HTMLSelectElement ? window.HTMLSelectElement.prototype
      : el instanceof window.HTMLTextAreaElement ? window.HTMLTextAreaElement.prototype
      : window.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
    el.dispatchEvent(new window.Event(el instanceof window.HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
const press = async (box: HTMLElement, text: string) => {
  const b = [...box.querySelectorAll('button')].find((x) => x.textContent?.trim() === text) as HTMLButtonElement;
  assert.ok(b, `no ${text} button`);
  await act(async () => b.dispatchEvent(new window.MouseEvent('click', { bubbles: true })));
};
const settle = () => act(async () => new Promise((res) => setTimeout(res, 10)));

await test('discord mapping: lists live roles, maps one to a job grade with a reason, re-syncs', async () => {
  assert.equal(describeTarget('job_grade', { jobId: 'police', grade: 3 }), 'job_grade · police 3');
  assert.equal(describeTarget('modifier', { deny: ['admin.*'] }), 'modifier · {"deny":["admin.*"]}');
  const realFetch = globalThis.fetch;
  const sent: { method: string; url: string; body: unknown }[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (init?.method === 'PUT' || init?.method === 'POST') {
      sent.push({ method: init.method, url, body: JSON.parse(String(init.body)) });
      return new Response(JSON.stringify({ success: true, sessions: 12 }));
    }
    if (url.endsWith('/api/admin/permissions')) {
      return new Response(JSON.stringify({ success: true, keys: [], staffRanks: [], gangs: [], jobs: [{ jobId: 'police', label: 'LSPD', grades: [{ grade: 0, id: 'cadet', label: 'Cadet' }, { grade: 3, id: 'sergeant', label: 'Sergeant' }], units: [] }] }));
    }
    return new Response(JSON.stringify({
      success: true, rolesAvailable: true,
      roles: [
        { discordRoleId: '111111', discordRoleName: 'LSPD Sergeant', mapped: false, type: null, target: null },
        { discordRoleId: '222222', discordRoleName: 'Booster', mapped: true, type: 'badge', target: { badge: 'supporter' } },
      ],
      unmapped: ['111111'],
      missing: [{ discordRoleId: null, discordRoleName: 'Old Role', type: 'badge', target: { badge: 'x' } }],
    }));
  }) as typeof fetch;
  const box = document.createElement('div');
  document.body.appendChild(box);
  const r = createRoot(box);
  try {
    await act(async () => r.render(<MappingsSection />));
    await settle();
    const text = box.textContent ?? '';
    for (const expected of ['LSPD Sergeant', 'Not mapped', 'badge · supporter', 'Old Role']) assert.ok(text.includes(expected), `missing ${expected}`);
    await press(box, 'Edit');
    await fill(box.querySelector('select[aria-label="Mapping type"]') as HTMLSelectElement, 'job_grade');
    await fill(box.querySelector('form select[aria-label="Job"]') as HTMLSelectElement, 'police');
    await fill(box.querySelector('form select[aria-label="Grade"]') as HTMLSelectElement, '3');
    await fill(box.querySelector('form input') as HTMLInputElement, 'Sergeants get grade 3');
    await act(async () => box.querySelector('form')!.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })));
    await settle();
    assert.deepEqual(sent.pop(), { method: 'PUT', url: '/api/admin/role-mappings/111111', body: { type: 'job_grade', target: { jobId: 'police', grade: 3 }, reason: 'Sergeants get grade 3' } });
    await press(box, 'Re-sync everyone');
    await settle();
    assert.equal(sent.pop()?.url, '/api/admin/role-mappings/resync');
    assert.ok((box.textContent ?? '').includes('12 signed-in members'));
  } finally {
    globalThis.fetch = realFetch;
    await act(async () => r.unmount());
  }
});

await test('items: the catalogue lists items and a new item is saved with its flags and a reason', async () => {
  const realFetch = globalThis.fetch;
  const puts: { url: string; body: unknown }[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === 'PUT') {
      puts.push({ url: String(input), body: JSON.parse(String(init.body)) });
      return new Response(JSON.stringify({ success: true }));
    }
    return new Response(JSON.stringify({ success: true, items: [
      { itemId: 'radio', label: 'NightRadio', labelAr: 'راديو', category: 'basic', stackable: false, maxStack: 1, usable: true, starter: true, active: true },
      { itemId: 'old_gun', label: 'Old gun', category: 'weapon', active: false },
    ] }));
  }) as typeof fetch;
  const box = document.createElement('div');
  document.body.appendChild(box);
  const r = createRoot(box);
  try {
    await act(async () => r.render(<ItemsSection />));
    await settle();
    const text = box.textContent ?? '';
    for (const expected of ['NightRadio', 'radio', 'Usable', 'Starter', 'Old gun', 'Inactive']) assert.ok(text.includes(expected), `missing ${expected}`);
    await press(box, 'New item');
    const form = box.querySelector('form')!;
    await fill(form.querySelector('input[aria-label="Item id"]') as HTMLInputElement, 'Bandage');
    await fill(form.querySelector('input[aria-label="Name (English)"]') as HTMLInputElement, 'Bandage');
    await fill(form.querySelector('input[aria-label="Category"]') as HTMLInputElement, 'medical');
    const stack = [...form.querySelectorAll('label')].find((l) => l.textContent?.includes('Stacks'))!.querySelector('input')!;
    await act(async () => stack.dispatchEvent(new window.MouseEvent('click', { bubbles: true })));
    await fill(form.querySelector('input[aria-label="Max stack"]') as HTMLInputElement, '10');
    await fill(form.querySelector('input[placeholder="Reason (required)"]') as HTMLInputElement, 'EMS needs bandages');
    await act(async () => form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })));
    await settle();
    assert.deepEqual(puts, [{
      url: '/api/admin/items/bandage',
      body: { label: 'Bandage', labelAr: '', category: 'medical', stackable: true, maxStack: 10, unique: false, usable: false, starter: false, active: true, reason: 'EMS needs bandages' },
    }]);
  } finally {
    globalThis.fetch = realFetch;
    await act(async () => r.unmount());
  }
});

// ─── Discord discipline roles on the phone ──────────────────────────────────
await test('phone: a jailed player cannot dial; others can', async () => {
  const dialled: string[] = [];
  const ctx = {
    appState: 'IN_GAME',
    t: (key: string) => key,
    notify: () => {},
    isOpen: () => true,
    set: () => () => {},
    game: {
      activeCharacter: { ...BLANK_CHARACTER_TEMPLATE, citizenId: '801', vehicles: [{ plate: 'AAA1', label: 'Car', state: 'stored' }] },
    },
  } as unknown as ModuleContext;
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    if (init?.method !== 'POST') return new Response(JSON.stringify({ success: true, state: {} }));
    dialled.push(`${String(url).split('?')[0]} ${String(init.body)}`);
    return new Response(JSON.stringify({ success: true, call: { callId: 'c', direction: 'out', number: '555-0123', status: 'ringing' } }));
  }) as typeof fetch;
  const box = document.createElement('div');
  document.body.appendChild(box);
  const r = createRoot(box);
  try {
    await act(async () => r.render(<PhoneModule ctx={ctx} />));
    const frame = box.querySelector('iframe')!.contentWindow!;
    const replies: Record<number, { success: boolean }> = {};
    frame.postMessage = ((m: { type?: string; id: number; response: { success: boolean } }) => {
      if (m.type === 'NUI_RESPONSE') replies[m.id] = m.response;
    }) as typeof frame.postMessage;
    let id = 0;
    const call = async (endpoint: string, data: object) => {
      const n = ++id;
      await act(async () => {
        window.dispatchEvent(new window.MessageEvent('message', { data: { type: 'NUI_CALL', endpoint, id: n, data }, source: frame, origin: window.location.origin }));
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
      return replies[n];
    };

    permissionStore.setFromAccount({ deny: ['phone.call'] });
    assert.equal((await call('calls:dial', { phoneNumber: '555-0123' })).success, false);
    assert.deepEqual(dialled, [], 'no call was started');

    permissionStore.setFromAccount({ deny: [] });
    assert.equal((await call('calls:dial', { phoneNumber: '555-0123' })).success, true);
    assert.deepEqual(dialled, ['/api/phone/801/calls {"number":"555-0123"}']);

    dialled.length = 0;
    assert.equal((await call('calls:dial', { phoneNumber: '911' })).success, true);
    assert.deepEqual(dialled, [], '911 first asks police or ambulance');
    const ambulance = [...box.querySelectorAll('button')].find((b) => b.textContent?.includes('Ambulance'))!;
    await act(async () => {
      ambulance.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    assert.deepEqual(dialled, ['/api/phone/801/911 {"service":"medical"}'], '911 goes to dispatch, not to a phone');
  } finally {
    globalThis.fetch = realFetch;
    permissionStore.clear();
    await act(async () => r.unmount());
  }
});

// ─── MDT: actions follow the officer's keys ─────────────────────────────────
await test('mdt shim: a change needing a key the officer lacks is refused before it is sent', async () => {
  const posted: unknown[] = [];
  const sent: string[] = [];
  let citizen: string | null = null;
  const attrs: Record<string, string> = {};
  const fake = {
    frameElement: { getAttribute: (n: string) => attrs[n] ?? null },
    fetch: async (_u: string, init: RequestInit) => {
      sent.push(JSON.parse(String(init.body)).event);
      citizen = new Headers(init.headers).get('X-NightOS-Citizen');
      return new Response(JSON.stringify({ success: true }));
    },
    EventSource: Object.assign(function () {}, { prototype: {} }),
    postMessage: (message: { type: string; data: { citizenid: string } }) => posted.push(message),
  } as unknown as { fetch: (u: string, i: RequestInit) => Promise<Response> };
  new Function('window', 'location', readFileSync('public/mdt/api-shim.js', 'utf8'))(fake, {
    href: 'http://127.0.0.1/mdt/index.html',
    origin: 'http://127.0.0.1',
  });
  const act_ = async (event: string) =>
    (await (await fake.fetch('http://127.0.0.1:8787/api/action', { method: 'POST', body: JSON.stringify({ event }) })).json()).success;

  attrs['data-mdt-citizen'] = '1001';
  attrs['data-mdt-keys'] = '';
  attrs['data-mdt-refusal'] = 'no';
  assert.equal(await act_('getReports'), true, 'a cadet reads');
  for (const e of ['saveReport', 'createBolo', 'giveCitation', 'issueWarrant', 'sendToJail']) assert.equal(await act_(e), false, e);
  assert.deepEqual(sent, ['getReports']);
  assert.equal(citizen, '1001', 'the active character is named');
  assert.deepEqual(posted[0], { type: 'setLocalCitizenId', data: { citizenid: '1001' } }, 'the terminal learns who is at it');
  attrs['data-mdt-keys'] = 'mdt.write fines.issue';
  assert.equal(await act_('saveReport'), true);
  assert.equal(await act_('giveCitation'), true);
  assert.equal(await act_('closeWarrant'), false, 'an officer cannot close warrants');
  delete attrs['data-mdt-keys'];
  assert.equal(await act_('issueWarrant'), true, 'without keys the server decides');
});

// ─── Player page: give and take items ───────────────────────────────────────
await test('player items: shows the slots and gives an item with a reason; only granted categories are listed', async () => {
  permissionStore.setFromAccount({ permissions: ['items.grant.basic'] });
  const realFetch = globalThis.fetch;
  const posts: { url: string; body: unknown }[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (init?.method === 'POST') {
      posts.push({ url, body: JSON.parse(String(init.body)) });
      return new Response(JSON.stringify({ success: true, items: [] }));
    }
    if (url === '/api/items') return new Response(JSON.stringify({ success: true, items: [{ itemId: 'radio', label: 'NightRadio', category: 'basic' }, { itemId: 'gun', label: 'Pistol', category: 'weapon' }] }));
    return new Response(JSON.stringify({ success: true, items: [{ label: 'NightPhone', count: 1 }, null] }));
  }) as typeof fetch;
  const box = document.createElement('div');
  document.body.appendChild(box);
  const r = createRoot(box);
  try {
    await act(async () => r.render(<CharacterActions c={{ citizenId: '1001', name: 'Sam' }} onDone={() => {}} />));
    await press(box, 'Items');
    await settle();
    assert.ok((box.textContent ?? '').includes('NightPhone ×1'));
    assert.ok((box.textContent ?? '').includes('NightRadio') && !(box.textContent ?? '').includes('Pistol'));
    await fill(box.querySelector('input[placeholder="Reason (required)"]') as HTMLInputElement, 'Lost radio');
    await act(async () => box.querySelector('form')!.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })));
    await settle();
    assert.deepEqual(posts, [{ url: '/api/admin/characters/1001/items/grant', body: { itemId: 'radio', amount: 1, reason: 'Lost radio' } }]);
  } finally {
    globalThis.fetch = realFetch;
    await act(async () => r.unmount());
    permissionStore.clear();
  }
});

await test('character slots: the account number limits creation; no number means two', async () => {
  assert.equal(readPermissionFields({ characterSlots: 1 }).characterSlots, 1);
  assert.equal(readPermissionFields({ characterSlots: 5 }).characterSlots, 2);
  assert.equal(readPermissionFields({ characterSlots: null }).characterSlots, 2);
  gameStore.resetSession();
  permissionStore.setFromAccount({ characterSlots: 1 });
  gameStore.setCharactersFromServer([{ ...BLANK_CHARACTER_TEMPLATE, citizenId: '1001', name: 'Sam Cole' }]);
  assert.equal(await gameStore.createCharacter({ name: 'Max Ray' }, '42'), null);
  permissionStore.clear();
  gameStore.resetSession();
});

// ─── Bosses and gangs ───────────────────────────────────────────────────────
await test('boss menu: lists what the character manages, offers only lower grades and sends the citizen header', async () => {
  const realFetch = globalThis.fetch;
  const posts: { url: string; body: unknown; citizen: string | null }[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (init?.method === 'POST') {
      posts.push({ url, body: JSON.parse(String(init.body)), citizen: new Headers(init.headers).get('X-NightOS-Citizen') });
      return new Response(JSON.stringify({ success: true, member: {} }));
    }
    if (url === '/api/me/managed') return new Response(JSON.stringify({ success: true, jobs: [], gangs: [{ gangId: 'ballas', label: 'Ballas', below: 2, grades: [] }] }));
    return new Response(JSON.stringify({ success: true, gang: { grades: [{ grade: 0, label: 'Recruit' }, { grade: 1, label: 'Member' }, { grade: 2, label: 'Boss' }] }, items: [{ citizenId: '1001', name: 'Sam', gang: { name: 'ballas', grade: 1 } }] }));
  }) as typeof fetch;
  const box = document.createElement('div');
  document.body.appendChild(box);
  const r = createRoot(box);
  try {
    await act(async () => r.render(<BossMenu citizenId="2002" onClose={() => {}} />));
    await settle();
    await settle();
    const options = [...box.querySelectorAll('form select option')].map((o) => o.textContent);
    assert.deepEqual(options, ['Recruit', 'Member', 'Remove (no gang)']);
    const [who, why] = [...box.querySelectorAll('form input')] as HTMLInputElement[];
    await fill(who, '1001');
    await fill(why, 'Joined');
    await act(async () => box.querySelector('form')!.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })));
    await settle();
    assert.deepEqual(posts, [{ url: '/api/gangs/ballas/members/1001', body: { grade: 0, reason: 'Joined' }, citizen: '2002' }]);
  } finally {
    globalThis.fetch = realFetch;
    await act(async () => r.unmount());
  }
});

await test('radio: closing keeps it on the channel; sign-out and losing the item disconnect', async () => {
  let open = false;
  let appState = 'IN_GAME';
  let items = ['radio'];
  const ctx = () =>
    ({
      appState,
      voice: { isRadioPttActive: false },
      game: { activeCharacter: { citizenId: '1001' }, hasItem: (n: string) => items.includes(n) },
      isOpen: () => open,
      set: () => () => {},
    }) as unknown as ModuleContext;
  const box = document.createElement('div');
  document.body.appendChild(box);
  const r = createRoot(box);
  const render = () => act(async () => r.render(<RadioModule ctx={ctx()} />));
  const frame = () => box.querySelector('iframe');

  await render();
  assert.equal(frame(), null, 'no connection before the first open');
  open = true;
  await render();
  const first = frame();
  assert.ok(first);
  open = false;
  await render();
  assert.equal(frame(), first, 'closing must not reload the radio');

  appState = 'SIGN_IN';
  await render();
  assert.equal(frame(), null);

  appState = 'IN_GAME';
  await render();
  assert.equal(frame(), null, 'signing in again does not reconnect by itself');
  open = true;
  await render();
  open = false;
  items = [];
  await render();
  assert.equal(frame(), null);
  await act(async () => r.unmount());
});

await test('dev tools render nothing without the staff permission', async () => {
  const ctx = {
    appState: 'IN_GAME',
    can: () => false,
    isOpen: () => true,
    set: () => () => {},
  } as unknown as ModuleContext;
  const box = document.createElement('div');
  const r = createRoot(box);
  await act(async () => r.render(<DevMenuModule ctx={ctx} />));
  assert.equal(box.innerHTML, '');
  await act(async () => r.unmount());
});

await test('phone: the handset last used is the one opened; another one starts over', async () => {
  const phone = (id: string) => ({ name: 'phone', metadata: { deviceId: id } }) as unknown as InventoryItem;
  const character = { ...BLANK_CHARACTER_TEMPLATE, citizenId: '900', inventory: [phone('dev_a'), phone('dev_b')] };
  assert.equal(phoneDeviceId(activePhone(character)), 'dev_a');
  choosePhone('900', character.inventory[1]!);
  assert.equal(phoneDeviceId(activePhone(character)), 'dev_b');
  assert.equal(phoneDeviceId(activePhone({ ...character, inventory: [phone('dev_a')] })), 'dev_a');

  const urls: string[] = [];
  let locked = true;
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    urls.push(String(input));
    return new Response(JSON.stringify({ success: true, locked }));
  }) as typeof fetch;
  const box = document.createElement('div');
  document.body.appendChild(box);
  const r = createRoot(box);
  const render = () => act(async () => r.render(<NightPhone isOpen character={character} onClose={() => {}} />));
  const src = () => box.querySelector('iframe')!.getAttribute('src')!;
  try {
    await render();
    await settle();
    assert.deepEqual(urls, ['/api/phone/900/state?device=dev_b']);
    assert.match(src(), /lockScreenPreview/);
    const first = box.querySelector('iframe');

    locked = false;
    choosePhone('900', character.inventory[0]!);
    await render();
    await settle();
    assert.notEqual(box.querySelector('iframe'), first);
    assert.doesNotMatch(src(), /lockScreenPreview/);
  } finally {
    globalThis.fetch = realFetch;
    await act(async () => r.unmount());
  }
});

await test('give: only nearby players are offered and a refusal is explained', async () => {
  const character = gameStore.getActiveCharacter();
  const before = { ...character };
  Object.assign(character, { citizenId: '1001', inventory: [{ id: 'w1', name: 'water', label: 'Water', count: 2, icon: 'x', weight: 1 }] });
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ success: true, players: [{ citizenId: '2002', name: 'Sam', distance: 3 }] }))) as typeof fetch;
  try {
    const res = await gameStore.nearbyPlayers();
    assert.deepEqual(res.players.map((p) => p.citizenId), ['2002']);
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ success: false, error: 'position_unavailable' }), { status: 503 })) as typeof fetch;
    assert.deepEqual(await gameStore.nearbyPlayers(), { success: false, players: [], code: 'position_unavailable' });
  } finally {
    globalThis.fetch = realFetch;
    Object.assign(character, before);
  }
});

await test('phone: the garage shows what is spawned in the game; weather is only what the server says', async () => {
  const car = (id: string, plate: string, label: string, state: string) => ({ id, plate, label, model: label, state });
  const ctx = {
    appState: 'IN_GAME',
    t: (key: string) => key,
    notify: () => {},
    isOpen: (id: string) => id === 'phone',
    set: () => () => {},
    game: {
      activeCharacter: {
        ...BLANK_CHARACTER_TEMPLATE,
        citizenId: '802',
        inventory: [{ name: 'phone' }],
        vehicles: [car('a', 'AAA 1', 'Falcon', 'stored'), car('b', 'BBB2', 'Falcon', 'out'), car('c', 'CCC3', 'Bison', 'impounded'), car('d', 'NT-4', 'Falcon Prime Eques 2003', 'stored'), car('e', 'NT-5', 'Falcon Prime Eques 2010', 'stored')],
      },
    },
  } as unknown as ModuleContext;
  let erlcUp = true;
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string) => {
    const path = String(url);
    if (path.endsWith('/weather')) return new Response(JSON.stringify({ success: true, weather: 'rain', time: null }));
    if (!path.endsWith('/vehicles/mine')) return new Response(JSON.stringify({ success: true }));
    return erlcUp
      ? new Response(JSON.stringify({ success: true, vehicles: [{ name: 'Falcon', plate: 'AAA1' }, { name: '2003 Falcon Prime Eques', plate: 'XYZ999' }] }))
      : new Response(JSON.stringify({ success: false, error: 'erlc_unavailable' }), { status: 503 });
  }) as typeof fetch;
  const box = document.createElement('div');
  document.body.appendChild(box);
  const r = createRoot(box);
  try {
    await act(async () => r.render(<PhoneModule ctx={ctx} />));
    const frame = box.querySelector('iframe')!.contentWindow!;
    const replies: Record<number, any> = {};
    frame.postMessage = ((m: { type?: string; id: number; response: unknown }) => {
      if (m.type === 'NUI_RESPONSE') replies[m.id] = m.response;
    }) as typeof frame.postMessage;
    let id = 0;
    const call = async (endpoint: string) => {
      const n = ++id;
      await act(async () => {
        window.dispatchEvent(new window.MessageEvent('message', { data: { type: 'NUI_CALL', endpoint, id: n, data: {} }, source: frame, origin: window.location.origin }));
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
      return replies[n];
    };
    const statuses = async () => (await call('garage:vehicles')).data.vehicles.map((v: { status: string }) => v.status);
    assert.deepEqual(await statuses(), ['out', 'garaged', 'impounded', 'out', 'garaged']);
    erlcUp = false;
    assert.deepEqual(await statuses(), ['garaged', 'out', 'impounded', 'garaged', 'garaged'], 'unreadable game: stored state');
    assert.deepEqual((await call('weather:now')).data, { weather: 'rain', time: null });
    assert.equal((await call('weather:get')).success, false, 'the widget gets nothing to build a forecast from');
  } finally {
    globalThis.fetch = realFetch;
    await act(async () => r.unmount());
  }
});

await test('calls: sound only while active, leaving hangs up, the app gets its own words', async () => {
  const log: string[] = [];
  const center = new CallCenter({
    join: async (url, token) => void log.push(`join ${url} ${token}`),
    leave: () => void log.push('leave'),
    setMuted: async (muted) => void log.push(`muted ${muted}`),
  });
  let status = 'ringing';
  const call = () => ({ callId: 'c1', direction: 'in', number: '555-100001', status, startedAt: '2026-12-24T00:00:00Z' });
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    const path = String(url).split('/calls/')[1];
    log.push(`${init?.method} ${path}`);
    if (path.endsWith('/answer')) status = 'active';
    if (path.endsWith('/voice')) return new Response(JSON.stringify({ success: true, url: 'wss://x', token: 'k' }));
    return new Response(JSON.stringify({ success: true, call: call() }));
  }) as typeof fetch;
  const settle = () => new Promise((resolve) => setTimeout(resolve, 10));
  try {
    const stop = center.watch('1001');
    await settle();
    assert.equal(center.current()?.status, 'ringing');
    assert.ok(!log.some((l) => l.startsWith('join')), 'no sound while ringing');
    await center.act('answer', 'c1');
    await settle();
    assert.ok(log.includes('join wss://x k'));
    assert.equal(await center.setMuted(true), true);
    await center.refresh();
    assert.equal(center.current()?.muted, true, 'a poll must not unmute');
    log.length = 0;
    stop();
    assert.equal(center.current(), null);
    assert.deepEqual(log, ['POST c1/hangup', 'leave']);
  } finally {
    globalThis.fetch = realFetch;
  }
  const done = { id: 'c2', status: 'missed', direction: 'out', number: '1', startedAt: 1, answeredAt: null, endedAt: 2, muted: false } as const;
  assert.equal(toAppCall(done).state, 'no_answer');
  assert.equal(toAppCall({ ...done, status: 'active' }).state, 'connected');
  assert.equal(toRecent({ ...done, status: 'ended', answeredAt: 1000, endedAt: 4000 }).duration_seconds, 3);
});

await test('messages: only what arrives after the start is announced, and only from others', async () => {
  const row = (lastAt: string, mine: boolean, unread: number) => ({ conversationId: 'k', number: '555-100001', unread, lastAt, lastMessage: { mine, text: lastAt, createdAt: lastAt } });
  let rows = [row('1', false, 1)];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify({ success: true, conversations: rows }))) as typeof fetch;
  const heard: string[] = [];
  const settle = () => new Promise((resolve) => setTimeout(resolve, 10));
  const signal = async () => {
    window.dispatchEvent(new window.CustomEvent('night:phone-signal'));
    await settle();
  };
  const stop = watchInbox('1001', 'd1', (_from, text) => heard.push(text));
  try {
    await settle();
    await signal();
    assert.deepEqual(heard, [], 'what was already there');
    rows = [row('2', false, 2)];
    await signal();
    await signal();
    rows = [row('3', true, 0)];
    await signal();
    assert.deepEqual(heard, ['2']);
  } finally {
    stop();
    globalThis.fetch = realFetch;
  }
});

await test('media: only uploads are taken from the phone app; a photo message is an image to it', async () => {
  const passed: string[] = [];
  const frame = { fetch: async (url: string) => (passed.push(String(url)), new Response('real')) } as unknown as Window;
  const taken: string[] = [];
  catchUploads(frame, async (token, file) => {
    taken.push(`${token} ${file.size}`);
    return token === 'ok' ? { id: 'm1', url: 'blob:x' } : { error: 'phone_full' };
  });
  assert.equal(await (await frame.fetch('/api/x')).text(), 'real');
  const form = new FormData();
  form.append('file', new Blob(['abc'], { type: 'audio/webm' }), 'a.webm');
  const good = await frame.fetch(`${UPLOAD_PREFIX}ok`, { method: 'POST', body: form });
  assert.deepEqual([good.ok, await good.json()], [true, { id: 'm1', url: 'blob:x' }]);
  assert.equal((await frame.fetch(`${UPLOAD_PREFIX}full`, { method: 'POST', body: form })).ok, false);
  assert.deepEqual([taken, passed], [['ok 3', 'full 3'], ['/api/x']]);
  assert.equal(await toBase64(fromBase64('aGVsbG8=', 'audio/webm;codecs=opus')), 'aGVsbG8=');
  const message = toAppMessage({ messageId: 'a', mine: false, type: 'photo', mediaId: 'm1' }, '1', '2');
  assert.deepEqual([message.message_type, message.media_asset_id], ['image', 'm1']);
  const note = toAppMessage({ messageId: 'b', type: 'voice', mediaId: 'm2', durationMs: 1500, waveform: [0.2, 0.9] }, '1', '2');
  assert.deepEqual([note.media_duration_ms, note.media_waveform], [1500, [0.2, 0.9]]);
  const bars = waveformParam(Array.from({ length: 96 }, (_, i) => i)).split(',');
  assert.equal(bars.length, 64);
  assert.equal(bars[63], '94');
});

await test('death screen: the emergency button calls EMS without a phone, or says why not', async () => {
  const realFetch = globalThis.fetch;
  const posted: string[] = [];
  const told: string[] = [];
  let status = 200;
  globalThis.fetch = (async (url: RequestInfo | URL) => {
    posted.push(String(url));
    return new Response(JSON.stringify({ success: status === 200 }), { status });
  }) as typeof fetch;
  const ctx = {
    t: (key: string) => key,
    notify: (n: { description: string }) => told.push(n.description),
    game: { activeCharacter: { citizenId: '801', inventory: [] } },
  } as unknown as Parameters<typeof requestEmergencyHelp>[0];
  try {
    await requestEmergencyHelp(ctx);
    status = 429;
    await requestEmergencyHelp(ctx);
    assert.equal(posted[0], '/api/ems/801/down');
    assert.deepEqual(told, ['ui.incoming_call.emergency_sent', 'ui.incoming_call.emergency_wait']);
  } finally {
    globalThis.fetch = realFetch;
  }
});

await test('phone apps: calendar times reach the app in ms; a due reminder is announced once', async () => {
  const event = toAppEvent({ id: 'e1', startsAt: 100, endsAt: 160 });
  assert.deepEqual([event.startsAt, event.endsAt], [100_000, 160_000]);
  const now = Math.floor(Date.now() / 1000);
  const events = [
    { id: 'due', title: 'Shift', startsAt: now + 540, reminderMinutes: 10, revision: 1 },
    { id: 'later', title: 'Court', startsAt: now + 7200, reminderMinutes: 10, revision: 1 },
    { id: 'none', title: 'No reminder', startsAt: now, reminderMinutes: null, revision: 1 },
  ];
  const asked: string[] = [];
  const real = { fetch: globalThis.fetch, window: (globalThis as { window?: unknown }).window };
  const signals = new EventTarget();
  Object.assign(globalThis, {
    window: signals,
    fetch: async (url: string) => (asked.push(String(url)), new Response(JSON.stringify({ events }))),
  });
  try {
    const due: string[] = [];
    const stop = watchReminders('C1', 'phn 1', (title) => due.push(title));
    await new Promise((r) => setTimeout(r, 20));
    signals.dispatchEvent(new Event('night:phone-signal'));
    await new Promise((r) => setTimeout(r, 20));
    stop();
    assert.deepEqual(due, ['Shift']);
    assert.equal(asked[0], '/api/phone/C1/calendar?device=phn%201');
    assert.equal(asked.length, 2);
  } finally {
    Object.assign(globalThis, real);
  }
});

await test('companies: the directory is filtered here, and a request offers only what the server allows', async () => {
  const list = [
    { id: 'police', name: 'Police', categoryId: 'gov', number: '555', availability: 'available' },
    { id: 'bank', name: 'Bank', categoryId: 'money', number: '', availability: 'closed' },
  ];
  const all = companyDirectory(list, {});
  assert.deepEqual(all.categories.map((c) => c.id), ['gov', 'money']);
  assert.deepEqual(companyDirectory(list, { search: 'ban' }).companies.map((c) => [c.id, c.canCall, c.acceptsRequests]), [['bank', false, false]]);
  assert.equal(companyDirectory(list, { categoryId: 'gov' }).companies.length, 1);
  const request = toAppRequest({ id: 'r1', status: 'new', canMessage: true, canClaim: true, canUpdateStatus: false });
  assert.deepEqual([request.actions.canClaim, request.actions.canReply, request.actions.allowedStatuses], [true, true, []]);
  const work = toAppWork({ canManage: false, newCount: 2 }, list[0], [{ status: 'waiting_customer' }], [], []);
  assert.deepEqual([work.role, work.permissions.canManageProfile, work.metrics.new, work.metrics.waiting], ['member', false, 2, 1]);
  assert.deepEqual([work.recentRequests.length, work.ownRequests.length], [1, 0]);
  const chat = toAppRequest({ id: 'r', isMine: false, customerName: 'Sam', messages: [{ authorName: 'Sam' }, { authorName: 'Ali' }, { isMine: true }] });
  assert.deepEqual(chat.messages.map((m) => m.authorLabel), ['customer', 'company', 'you']);
});

await test('crewlink: a missing profile asks for one; a guest gets no ping button', async () => {
  const phone = { citizenId: 'C1' };
  const none = await toCrewState(phone, { profile: { exists: false } });
  assert.deepEqual([none.authenticated, none.profile, none.activeGroup], [false, null, null]);
  const state = await toCrewState(phone, {
    profile: { exists: true, id: 'C1', displayName: 'Sam', sharing: false },
    activeGroup: { id: 'g', role: 'guest', code: null, members: [{ id: 'C1', name: 'Sam' }], pings: [{ id: 'p', createdBy: 'C1' }] },
    invitations: [{ id: 'h', inviterName: 'Alex' }],
  });
  assert.deepEqual([state.profile?.username, state.profile?.mapVisible, state.invitations[0].inviterUsername], ['Sam', false, 'Alex']);
  assert.deepEqual([state.activeGroup?.allowMemberPings, state.activeGroup?.pings[0].creatorUsername], [false, 'Sam']);
  const owned = await toCrewState(phone, { activeGroup: { id: 'g', role: 'owner', members: [] } });
  assert.deepEqual([state.activeGroup?.isOwner, owned.activeGroup?.isOwner], [false, true]);
});

await test('citymarkt: the app gets its field names and no states the server lacks', async () => {
  const phone = { citizenId: 'C1' };
  const listing = await toAppListing(phone, { id: 'a1', condition: 'used', priceType: 'fixed', price: 500, number: '5550100', seller: { name: 'Sam' }, images: [] });
  assert.deepEqual(
    [listing.item_condition, listing.price_type, listing.phone_number, listing.show_phone, listing.seller_name, listing.status, listing.is_favorite],
    ['used', 'fixed', '5550100', true, 'Sam', 'active', false]
  );
  const profile = await toAppMarketProfile(phone, {});
  assert.deepEqual([profile.exists, profile.display_name], [false, '']);
});

await test('mail: string ids become numbers and back, and filters apply to the page', async () => {
  const ids = new MailIds();
  const mail = toAppMail(ids, { id: 'mal_1', folder: 'box_9', from: { username: 'sam' }, to: ['alex'], subject: 'Hi', read: false });
  assert.deepEqual([mail.id, mail.sender, mail.recipients, mail.folder], [1, 'sam@ifruit.com', ['alex@ifruit.com'], 'mailbox:2']);
  assert.deepEqual([ids.str(1), ids.str('mailbox:2'), ids.str('inbox')], ['mal_1', 'box_9', 'inbox']);
  assert.equal(matchesMail(mail, 'alex@ifruit.com', 'hi', { read: 'unread', address: 'to-me' }), true);
  assert.equal(matchesMail(mail, 'alex@ifruit.com', 'bye'), false);
});

await test('picstagram: replies hang under their comment, and reports keep the app reasons', async () => {
  const names = new Map<string, string>();
  const post = await toSocialPost({ citizenId: 'C1' }, names, { id: 'p2', author: { id: 'acc_1', username: 'sam' }, text: 'hi', replyToId: 'p1', isViewed: true });
  assert.deepEqual([post.parent_id, post.profile_id, post.handle, post.seen, post.verified], ['p1', 'acc_1', 'sam', true, false]);
  assert.equal(names.get('acc_1'), 'sam');
  const report = toSocialReport({ id: 'r', app: 'citymarkt', targetType: 'listing', reason: 'prohibited', target: { title: 'Gun' } });
  assert.deepEqual([report.target_type, report.reason, report.details], ['post', 'illegal', 'citymarkt · Gun']);
});

  await test('mail in the bin carries the mark the app offers Restore by', () => {
    const ids = new MailIds();
    assert.ok(toAppMail(ids, { id: 'm1', folder: 'trash', createdAt: 1 }).trashed_at);
    assert.equal(toAppMail(ids, { id: 'm2', folder: 'inbox', createdAt: 1 }).trashed_at, null);
  });

  await test('DarkChat shows usernames only and names kinds of media', async () => {
    const account = { id: 'acc_1', username: 'ghost', displayName: 'Ghost', citizenId: 'NT-9' };
    const chat = toDarkConversation({ id: 'dcv_1', with: account, lastMessage: { body: '', mediaId: 'med_1' }, lastMessageAt: 0 });
    assert.equal(chat.peer.darkId, '@ghost');
    assert.equal(chat.lastMessage, '📎');
    assert.ok(!JSON.stringify(chat).includes('NT-9'));
    const first = { id: 'a', isMine: true, body: 'hi', createdAt: 1000 };
    const reply = await toDarkMessage({ citizenId: 'NT-1' }, { id: 'b', isMine: false, body: 'yo', replyToId: 'a', createdAt: 2000 }, [first]);
    assert.equal(reply.direction, 'received');
    assert.equal(reply.replyBody, 'hi');
    assert.equal(darkReportReason('threats'), 'harassment');
    assert.equal(darkReportReason('illegal'), 'prohibited');
  });

console.log(`panel behaviour: ${passed} passed`);
