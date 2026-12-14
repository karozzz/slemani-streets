import { MODULES_OFF } from '../../content/cityModules';

/** Feature module id from its file path (`./modules/<id>.ts`); lower camel case or it fails loudly. */
export function idOf(path: string): string {
  const m = /\/([A-Za-z0-9]+)\.ts$/.exec(path);
  if (!m?.[1]) throw new Error(`feature module file name must be lower camel case: ${path}`);
  return m[1];
}

/**
 * Ids of the modules present in this build (stat rows, milestones and list tasks of absent modules hide), from the
 * file names alone: a module may import this, never `moduleRegistry`, which imports every module (a cycle that leaves
 * a module undefined in the production bundle).
 */
export const FEATURE_MODULE_IDS: ReadonlySet<string> = new Set(
  Object.keys(import.meta.glob('./modules/*.ts'))
    .map(idOf)
    .filter((id) => !MODULES_OFF.has(id)),
);
