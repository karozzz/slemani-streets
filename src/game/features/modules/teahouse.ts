import type { InteriorKind } from '../../../content/interiors';
import type { ModuleHost } from '../host';
import type { FeatureModule } from '../module';
import { foodCommands } from './food';

/** How close (m) to a room spot the player stands for its B prompt. */
const SPOT_REACH = 1.6;
const BLIP_COLOR = '#c8803a';

/**
 * Free-roam teahouse rooms (content/interiors `ERBIL_INTERIORS`): at the counter the host pours tea through the food
 * panel (food hours, food prices), at the table B opens the dominoes; open doors show on the map. Hospitality only:
 * tea, no alcohol, no money at the table.
 */
export default function createTeahouse(): FeatureModule {
  let host: ModuleHost | null = null;
  const doors: Array<{ x: number; z: number; kind: InteriorKind }> = [];
  /** The room whose counter the player last stood at (the food panel shows its name). */
  let roomKey: string | null = null;
  return {
    id: 'teahouse',
    placeIndoors: true,
    bind(h) {
      host = h;
    },
    place(w) {
      if (!host || w.mode !== 'foot' || w.heat > 0) return null;
      const at = host.interiorSpotNear(w.x, w.y, w.z, SPOT_REACH);
      // No hour check: a guest still inside at closing time hears "closed" from the food panel itself.
      if (at?.kind !== 'teahouse') return null;
      roomKey = at.nameKey;
      if (at.spot === 'counter') return { kind: 'food', labelKey: 'food.offerTea' };
      // The game opens the dominoes table for this kind (Game.featureAction).
      if (at.spot === 'table') return { kind: 'teahouse', labelKey: 'dominoes.invite' };
      return null;
    },
    usePlace(kind) {
      if (kind !== 'food') return;
      foodCommands.roomKey = roomKey;
      host?.openPanel('food');
    },
    blips(out) {
      if (!host) return;
      doors.length = 0;
      host.openInteriorDoors(doors);
      for (const d of doors)
        if (d.kind === 'teahouse') out.push({ x: d.x, z: d.z, color: BLIP_COLOR, shape: 'square' });
    },
    dispose() {
      host = null;
    },
  };
}
