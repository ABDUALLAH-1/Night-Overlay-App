/**
 * Module contract checks (run in CI): every feature module must keep these
 * true, so a new panel cannot silently break keys, gating or translations.
 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { MODULE_MANIFEST, KEYBIND_ORDER, type ModuleManifest } from '../src/modules/manifest';
import { DEFAULT_KEYBINDS, ROBLOX_RESERVED_KEYS } from '../src/lib/settingsStore';
import { en } from '../src/i18n/locales/en';
import { ar } from '../src/i18n/locales/ar';

const modules: readonly ModuleManifest[] = MODULE_MANIFEST;
let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  ok  ${name}`);
}

function lookup(table: unknown, key: string): unknown {
  return key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], table);
}

function flatKeys(node: unknown, prefix = ''): string[] {
  if (typeof node !== 'object' || node === null) return [prefix];
  return Object.entries(node).flatMap(([k, v]) => flatKeys(v, prefix ? `${prefix}.${k}` : k));
}

test('module ids are unique', () => {
  const ids = modules.map((m) => m.id);
  assert.equal(new Set(ids).size, ids.length, `duplicate id in ${ids.join(', ')}`);
});

test('each keybind opens one module, and the lookup order lists exactly those', () => {
  const bound = modules.filter((m) => m.keybind);
  // Only the department key is shared: the player's job picks the screen.
  const actions = bound.filter((m) => !m.requires?.ems && !m.requires?.dot && m.id !== 'courtLaptop').map((m) => m.keybind);
  assert.equal(new Set(actions).size, actions.length, 'two modules share a keybind');
  assert.deepEqual([...KEYBIND_ORDER].sort(), bound.map((m) => m.id).sort());
  for (const m of bound) assert.ok(DEFAULT_KEYBINDS[m.keybind!], `${m.id}: unknown keybind ${m.keybind}`);
});

test('module default keys are F-keys, unique and never F9/F11/F12', () => {
  const seen = new Map<string, string>();
  for (const m of modules.filter((x) => x.keybind)) {
    // The department key is shared on purpose: the player's job picks the screen.
    if (m.requires?.ems || m.requires?.dot || m.id === 'courtLaptop') continue;
    const key = DEFAULT_KEYBINDS[m.keybind!].defaultKey;
    assert.match(key, /^F([1-9]|1[0-9]|2[0-4])$/, `${m.id}: default key ${key} is not an F-key`);
    assert.ok(!ROBLOX_RESERVED_KEYS.includes(key), `${m.id}: ${key} is reserved by Roblox`);
    assert.ok(!seen.has(key), `${m.id} and ${seen.get(key)} both default to ${key}`);
    seen.set(key, m.id);
  }
});

test('no default keybind clashes with another or uses a Roblox key', () => {
  const seen = new Map<string, string>();
  for (const item of Object.values(DEFAULT_KEYBINDS)) {
    // [E] is locked to world interaction; the ATM and the dealer share it by design.
    if (item.isLocked) continue;
    const key = item.defaultKey.toLowerCase();
    assert.ok(!ROBLOX_RESERVED_KEYS.map((k) => k.toLowerCase()).includes(key), `${item.id}: ${item.defaultKey} is reserved by Roblox`);
    assert.ok(!seen.has(key), `${item.id} and ${seen.get(key)} both default to ${item.defaultKey}`);
    seen.set(key, item.id);
  }
});

test('every gated module has a refusal toast for each rule', () => {
  for (const m of modules) {
    if (m.requires?.police) assert.ok(m.denied?.police, `${m.id}: police rule without a toast`);
    if (m.requires?.ems) assert.ok(m.denied?.ems, `${m.id}: ems rule without a toast`);
    if (m.requires?.dot) assert.ok(m.denied?.dot, `${m.id}: dot rule without a toast`);
    if (m.requires?.anyItem?.length) assert.ok(m.denied?.item, `${m.id}: item rule without a toast`);
  }
});

test('every module string exists in English and Arabic', () => {
  for (const m of modules) {
    const keys = [m.title, m.denied?.police?.title, m.denied?.police?.description, m.denied?.ems?.title, m.denied?.ems?.description, m.denied?.dot?.title, m.denied?.dot?.description, m.denied?.item?.title, m.denied?.item?.description];
    for (const key of keys.filter(Boolean) as string[]) {
      for (const [lang, table] of [['en', en], ['ar', ar]] as const) {
        const value = lookup(table, key);
        assert.ok(typeof value === 'string' && value.trim(), `${m.id}: ${key} missing in ${lang}`);
      }
    }
  }
  assert.ok(lookup(en, 'modules.failed') && lookup(ar, 'modules.failed'), 'modules.failed missing');
});

test('English and Arabic have the same keys', () => {
  const enKeys = new Set(flatKeys(en));
  const arKeys = new Set(flatKeys(ar));
  const missingAr = [...enKeys].filter((k) => !arKeys.has(k));
  const missingEn = [...arKeys].filter((k) => !enKeys.has(k));
  assert.deepEqual(missingAr, [], `missing in ar: ${missingAr.join(', ')}`);
  assert.deepEqual(missingEn, [], `missing in en: ${missingEn.join(', ')}`);
});

test('English and Arabic use the same {placeholders} in every string', () => {
  const placeholders = (v: unknown) => (typeof v === 'string' ? (v.match(/\{\w+\}/g) ?? []).sort().join() : '');
  const bad = flatKeys(en).filter((k) => placeholders(lookup(en, k)) !== placeholders(lookup(ar, k)));
  assert.deepEqual(bad, [], `placeholders differ: ${bad.join(', ')}`);
});

test('no inline Arabic/English string pairs (use the translation files)', () => {
  const inline = /language\s*===\s*'ar'\s*\?\s*['`]/g;
  const hits: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const full = path.join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (/\.tsx?$/.test(name)) {
        const text = readFileSync(full, 'utf8');
        for (const m of text.matchAll(inline)) hits.push(`${full}:${text.slice(0, m.index).split('\n').length}`);
      }
    }
  };
  walk('src');
  assert.deepEqual(hits, [], `move these strings into src/i18n/locales: ${hits.join(', ')}`);
});

console.log(`module contract: ${passed} passed`);
