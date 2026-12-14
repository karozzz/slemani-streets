import { perksBetween, xpFor } from '../../../content/progression';
import type { GameHost, ModuleHost } from '../host';
import type { FeatureModule } from '../module';

/** Adds `xp` and announces every perk the level reached opens. */
export function awardXp(host: Pick<GameHost, 'addXp' | 'level' | 'notify'>, xp: number): void {
  const before = host.level();
  host.addXp(xp);
  for (const perk of perksBetween(before, host.level())) host.notify(`xp.perk.${perk}`);
}

/** Backlog G03: every recorded stat the city thanks you for gives XP; a level that opens something says so. */
export default function createXp(): FeatureModule {
  let host: ModuleHost | null = null;
  return {
    id: 'xp',
    bind(h) {
      host = h;
    },
    onRecord(id, amount) {
      const xp = xpFor(id, amount);
      if (!host || xp === 0) return;
      awardXp(host, xp);
    },
    dispose() {
      host = null;
    },
  };
}
