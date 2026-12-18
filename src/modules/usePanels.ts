import { useCallback, useMemo, useState } from 'react';
import { MODULE_IDS, MODULE_MANIFEST, type ModuleId, type ModuleManifest } from './manifest';

export type PanelSetter = (val: boolean | ((prev: boolean) => boolean)) => void;
export type PanelOpenState = Record<ModuleId, boolean>;

export interface PanelControls {
  open: PanelOpenState;
  /** Stable setter for one module, shaped like a React state setter. */
  setter: (id: ModuleId) => PanelSetter;
  /** Closes every module whose manifest matches. */
  closeWhere: (match: (module: ModuleManifest) => boolean) => void;
  /** True when any open module matches. */
  anyOpen: (match: (module: ModuleManifest) => boolean) => boolean;
}

const ALL_CLOSED = Object.fromEntries(MODULE_IDS.map((id) => [id, false])) as PanelOpenState;

/** One open/closed flag per module, replacing a useState per panel. */
export function usePanels(): PanelControls {
  const [open, setOpen] = useState<PanelOpenState>(ALL_CLOSED);

  const setters = useMemo(() => {
    const entries = MODULE_IDS.map((id): [ModuleId, PanelSetter] => [
      id,
      (val) =>
        setOpen((prev) => {
          const next = typeof val === 'function' ? val(prev[id]) : val;
          return next === prev[id] ? prev : { ...prev, [id]: next };
        }),
    ]);
    return Object.fromEntries(entries) as Record<ModuleId, PanelSetter>;
  }, []);

  const setter = useCallback((id: ModuleId) => setters[id], [setters]);

  const closeWhere = useCallback((match: (module: ModuleManifest) => boolean) => {
    setOpen((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const module of MODULE_MANIFEST) {
        if (prev[module.id] && match(module)) {
          next[module.id] = false;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, []);

  const anyOpen = useCallback(
    (match: (module: ModuleManifest) => boolean) => MODULE_MANIFEST.some((m) => open[m.id] && match(m)),
    [open]
  );

  return useMemo(() => ({ open, setter, closeWhere, anyOpen }), [open, setter, closeWhere, anyOpen]);
}
