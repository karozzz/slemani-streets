import type { FeatureModule } from './module';
import { FEATURE_MODULE_IDS, idOf } from './moduleIds';

export { FEATURE_MODULE_IDS };

/** A module file's default export: a factory, so every hub (and every test) gets fresh module state. */
export type ModuleFactory = () => FeatureModule;

/** Every file in `./modules/` is a feature module; adding one needs no edit here (seams S0). */
const files = import.meta.glob<{ default: ModuleFactory }>('./modules/*.ts', { eager: true });

const ENTRIES: ReadonlyArray<{ id: string; create: ModuleFactory }> = Object.entries(files)
  .map(([path, mod]) => ({ id: idOf(path), create: mod.default }))
  .filter((e) => FEATURE_MODULE_IDS.has(e.id))
  .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

/** Fresh instances of every module, in id order. A module whose `id` differs from its file name fails loudly. */
export function createModules(
  entries: ReadonlyArray<{ id: string; create: ModuleFactory }> = ENTRIES,
): FeatureModule[] {
  return entries.map((e) => {
    const m = e.create();
    if (m.id !== e.id) throw new Error(`feature module ${e.id}.ts declares id "${m.id}"`);
    return m;
  });
}

/** A stat row belongs on the stats page: shown, and its module (if it names one) is in this build. */
export function statShown(d: { shown: boolean; module?: string | undefined }, ids = FEATURE_MODULE_IDS): boolean {
  return d.shown && (d.module === undefined || ids.has(d.module));
}

/** A milestone can be reached in this build (its module, if it names one, is present). */
export function milestoneShown(m: { module?: string | undefined }, ids = FEATURE_MODULE_IDS): boolean {
  return m.module === undefined || ids.has(m.module);
}
