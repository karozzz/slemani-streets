import { BoxGeometry, CylinderGeometry, SphereGeometry, type BufferGeometry } from 'three/webgpu';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  FOOD_ITEMS,
  FOOD_STALLS,
  FOOD_TUNING,
  buyFood,
  stallClosed,
  type FoodItemId,
  type FoodResult,
} from '../../../content/food';
import type { ModuleHost } from '../host';
import type { FeatureModule } from '../module';
import { StreetSpots, tinted } from '../streetSpots';

/** A cart with an awning in kilim madder, ochre and indigo (not the flag's colours), a grill, a teapot and a wisp of steam: original, plain shapes. */
function stallGeometry(): BufferGeometry {
  const parts = [
    tinted(new BoxGeometry(1.7, 0.95, 0.75), '#8a5a33', 0, 0.475, 0),
    tinted(new BoxGeometry(1.72, 0.06, 0.77), '#d8c7a4', 0, 0.98, 0),
    tinted(new BoxGeometry(0.05, 1.3, 0.05), '#3b3b3b', -0.8, 1.6, -0.33),
    tinted(new BoxGeometry(0.05, 1.3, 0.05), '#3b3b3b', 0.8, 1.6, -0.33),
    tinted(new BoxGeometry(0.62, 0.05, 1.0), '#9c3b22', -0.62, 2.27, 0),
    tinted(new BoxGeometry(0.62, 0.05, 1.0), '#d9a441', 0, 2.27, 0),
    tinted(new BoxGeometry(0.62, 0.05, 1.0), '#2d3f73', 0.62, 2.27, 0),
    tinted(new BoxGeometry(0.7, 0.08, 0.4), '#222222', -0.35, 1.05, 0.1),
    tinted(new CylinderGeometry(0.12, 0.14, 0.24, 12), '#c9a347', 0.45, 1.13, 0.05),
    tinted(new SphereGeometry(0.06, 8, 6), '#f4f4f2', -0.35, 1.3, 0.1),
    tinted(new SphereGeometry(0.08, 8, 6), '#f4f4f2', -0.3, 1.52, 0.12),
    tinted(new SphereGeometry(0.05, 8, 6), '#f4f4f2', -0.38, 1.76, 0.08),
  ];
  const merged = mergeGeometries(parts);
  if (!merged) throw new Error('food stall geometry did not merge');
  return merged;
}

/** What the food panel shows; written when the panel opens and after each sale. */
export interface FoodView {
  /** Read live: the HUD's cash readout stands still while the game is paused behind the panel. */
  readonly cash: number;
  readonly health: number;
  readonly maxHealth: number;
  readonly closed: boolean;
}

/** The panel's door into the module (set while bound). */
export const foodCommands: {
  view: () => FoodView;
  buy: (id: FoodItemId) => FoodResult | null;
  /** The room (`common` namespace `interior.*` key) whose counter opened the panel; null at a street stall. */
  roomKey: string | null;
} = {
  view: () => ({ cash: 0, health: 0, maxHealth: 100, closed: false }),
  buy: () => null,
  roomKey: null,
};

const BLIP_COLOR = '#f08a24';

/** Backlog G01: eight food stalls; use one, pick tea, samoon and kebab or a dolma plate, pay and heal. */
export default function createFood(): FeatureModule {
  let host: ModuleHost | null = null;
  let spots: StreetSpots | null = null;
  /** A meal was bought in the (pausing) panel: its sounds play once the game runs again. */
  let ate = false;
  return {
    id: 'food',
    bind(h) {
      host = h;
      spots?.dispose();
      spots = new StreetSpots(h, h.root, 'foodStalls', FOOD_STALLS, stallGeometry(), FOOD_TUNING, BLIP_COLOR);
      foodCommands.view = () => {
        const n = h.needs();
        return { cash: h.cash(), health: n.health, maxHealth: n.maxHealth, closed: stallClosed(h.hour()) };
      };
      foodCommands.buy = (id) => {
        const item = FOOD_ITEMS.find((i) => i.id === id);
        if (!item) throw new Error(`unknown food item ${id}`);
        const n = h.needs();
        const r = buyFood(h.cash(), n.health, n.maxHealth, h.hour(), item);
        if (!r.ok) return r;
        if (!h.spend(r.paid)) return { ok: false, reason: 'poor' };
        h.heal(r.health - n.health);
        h.record('meals', 1);
        ate = true;
        return r;
      };
    },
    step(dt, w) {
      spots?.step(dt, w.x, w.z);
      if (ate && host) {
        ate = false;
        host.sound('coin');
        host.sound('sip');
      }
    },
    place(w) {
      if (!spots || !host || host.quietAt(w.x, w.z)) return null;
      if (spots.at(w.x, w.y, w.z, FOOD_TUNING.reach) < 0) return null;
      // Hospitality (CLAUDE.md culture rules): while the stall is open the seller calls you over for a glass of tea.
      return { kind: 'food', labelKey: stallClosed(host.hour()) ? 'food.invite' : 'food.offerTea' };
    },
    usePlace() {
      foodCommands.roomKey = null;
      host?.openPanel('food');
    },
    blips(out) {
      if (!spots) return;
      for (let i = 0; i < FOOD_STALLS.length; i++) {
        const p = spots.where(i);
        if (p) out.push({ x: p.x, z: p.z, color: BLIP_COLOR, shape: 'square' });
      }
    },
    crowdSpots(out) {
      if (!spots || !host) return;
      const open = !stallClosed(host.hour());
      for (let i = 0; i < FOOD_STALLS.length; i++) {
        const it = spots.items[i];
        const placed = it !== undefined && it.placed && spots.where(i) !== null;
        out.push({ x: it?.x ?? 0, z: it?.z ?? 0, open: open && placed, shop: false });
      }
    },
    dispose() {
      spots?.dispose();
      spots = null;
      host = null;
      foodCommands.buy = () => null;
    },
  };
}
