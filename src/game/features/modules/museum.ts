import type { InteriorKind } from '../../../content/interiors';
import type { ModuleHost } from '../host';
import type { FeatureModule } from '../module';
import { awardXp } from './xp';

/** XP for the first visit to each museum room (once per profile: a `museum:<room>` found key). */
export const MUSEUM_FIRST_VISIT_XP = 30;
/** How close (m) to a plaque spot the player stands for the B prompt. */
const SPOT_REACH = 1.2;
/** Any spot of the room within this reach means the player is inside it (rooms are under 15 m across). */
const ROOM_REACH = 15;
const BLIP_COLOR = '#7a3b6b';

/**
 * Museum rooms (content/interiors kind 'museum'): B at a plaque shows its text, the first step inside a room gives a
 * little XP once per profile, open doors show on the map. Quiet by design: nothing to buy, no NPC talk.
 */
export default function createMuseum(): FeatureModule {
  let host: ModuleHost | null = null;
  let plaqueKey: string | null = null;
  const doors: Array<{ x: number; z: number; kind: InteriorKind }> = [];
  return {
    id: 'museum',
    placeIndoors: true,
    bind(h) {
      host = h;
    },
    step(_dt, w) {
      if (!host || !w.indoors) return;
      const at = host.interiorSpotNear(w.x, w.y, w.z, ROOM_REACH);
      if (at?.kind !== 'museum' || !host.markFound(`museum:${at.nameKey}`)) return;
      awardXp(host, MUSEUM_FIRST_VISIT_XP);
      host.notify('museum.firstVisit', { xp: MUSEUM_FIRST_VISIT_XP });
    },
    place(w) {
      if (!host || w.mode !== 'foot') return null;
      const at = host.interiorSpotNear(w.x, w.y, w.z, SPOT_REACH);
      if (at?.kind !== 'museum' || !at.spot.startsWith('plaque')) return null;
      plaqueKey = `museum.${at.spot}`;
      return { kind: 'museum', labelKey: 'museum.read' };
    },
    usePlace() {
      if (host && plaqueKey) host.notify(plaqueKey);
    },
    blips(out) {
      if (!host) return;
      doors.length = 0;
      host.openInteriorDoors(doors);
      for (const d of doors) if (d.kind === 'museum') out.push({ x: d.x, z: d.z, color: BLIP_COLOR, shape: 'square' });
    },
    dispose() {
      host = null;
    },
  };
}
