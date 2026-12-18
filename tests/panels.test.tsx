/**
 * Panel behaviour tests: roleplay gating, open/close, close-all and
 * per-module error isolation. Run with `npm run test:panels`.
 */
import './helpers/dom-setup';
import assert from 'node:assert/strict';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { toast } from 'sonner';
import { MODULE_MANIFEST, getModule, type ModuleId, type ModuleManifest } from '../src/modules/manifest';
import { checkModuleAccess } from '../src/lib/overlaySystems';
import { runOverlaySystem, type KeybindHandlers } from '../src/hooks/useOverlayKeybinds';
import { usePanels, type PanelControls, type PanelOpenState } from '../src/modules/usePanels';
import { ModuleErrorBoundary } from '../src/modules/ModuleErrorBoundary';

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
const access = (p: Player) => ({ hasItem: (n: string) => p.items.includes(n), isPolice: () => p.police });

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

await test('a refused keybind leaves the module closed and shows one toast', () => {
  const panels = fakePanels();
  toasts.length = 0;
  runOverlaySystem('mdt', handlers(civilian, panels), t);
  runOverlaySystem('phone', handlers(civilian, panels), t);
  assert.equal(panels.open.mdt, false);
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
console.log(`panel behaviour: ${passed} passed`);
