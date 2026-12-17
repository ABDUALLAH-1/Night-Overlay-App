import { getModule, KEYBIND_ORDER, type DeniedMessage, type ModuleId, type ModuleManifest } from '@/modules/manifest';
import type { KeybindAction } from '@/lib/settingsStore';

export interface AccessContext {
  hasItem: (name: string) => boolean;
  isPolice: () => boolean;
}

/**
 * The roleplay rule that gates a module, from its manifest. Returns null when
 * the player may open it, otherwise the toast for the rule that refused
 * (police first, then items), or `{}` when that rule has no toast.
 */
export function checkModuleAccess(module: ModuleManifest, ctx: AccessContext): Partial<DeniedMessage> | null {
  const rules = module.requires;
  if (!rules) return null;
  if (rules.police && !ctx.isPolice()) return module.denied?.police ?? {};
  if (rules.anyItem && !rules.anyItem.some((item) => ctx.hasItem(item))) return module.denied?.item ?? {};
  return null;
}

/** Modules a keybind toggles in game, in lookup order. */
export const OVERLAY_SYSTEMS: readonly { action: KeybindAction; id: ModuleId }[] = KEYBIND_ORDER.map((id) => ({
  action: getModule(id).keybind!,
  id,
}));
