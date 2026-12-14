import type { ComponentType } from 'react';

/**
 * Feature UI found by folder (seams S0): `src/ui/features/<id>/panel.tsx` (a full panel opened with
 * `host.openPanel('<id>')`) and `src/ui/features/<id>/slot.tsx` (a small always-mounted HUD piece). Each file's
 * default export is the component; adding a folder needs no edit here.
 */
type ComponentModule = { default: ComponentType };

function byFolder(files: Record<string, ComponentModule>): ReadonlyArray<{ id: string; Component: ComponentType }> {
  return Object.entries(files)
    .map(([path, mod]) => {
      const m = /^\.\/([A-Za-z0-9]+)\//.exec(path);
      if (!m?.[1]) throw new Error(`feature UI folder name must be lower camel case: ${path}`);
      return { id: m[1], Component: mod.default };
    })
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export const FEATURE_PANELS: ReadonlyMap<string, ComponentType> = new Map(
  byFolder(import.meta.glob<ComponentModule>('./*/panel.tsx', { eager: true })).map((e) => [e.id, e.Component]),
);

export const FEATURE_SLOTS = byFolder(import.meta.glob<ComponentModule>('./*/slot.tsx', { eager: true }));
