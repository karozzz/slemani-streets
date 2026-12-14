import { BoxGeometry, Color, ConeGeometry, type BufferGeometry } from 'three/webgpu';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { createStore } from 'zustand/vanilla';
import {
  HOMES,
  HOME_TUNING,
  canBuy,
  canLieLow,
  homeKey,
  restHour,
  type BuyCheck,
  type Home,
} from '../../../content/homes';
import { HOSPITALITY, PantrySchema, pantryRest, stockPantry, type Pantry } from '../../../content/hospitality';
import type { ModuleHost } from '../host';
import { carriedGoods } from './bazaarShop';
import type { FeatureModule } from '../module';
import { StreetSpots, tinted } from '../streetSpots';

/** A door sign on a post with a small roof shape: original, plain shapes. */
function signGeometry(): BufferGeometry {
  const roof = new ConeGeometry(0.5, 0.3, 4);
  roof.rotateY(Math.PI / 4);
  const parts = [
    tinted(new BoxGeometry(0.08, 1.5, 0.08), '#4a4038', 0, 0.75, 0),
    tinted(new BoxGeometry(0.7, 0.5, 0.06), '#e8dcc4', 0, 1.55, 0),
    tinted(new BoxGeometry(0.22, 0.3, 0.07), '#7a4a2a', 0, 1.47, 0),
    tinted(roof, '#9c3b22', 0, 1.95, 0),
  ];
  const merged = mergeGeometries(parts);
  if (!merged) throw new Error('home sign geometry did not merge');
  return merged;
}

const SALE_COLOR = '#d9a441';
const OWN_COLOR = '#3fae6a';

/** What the home panel shows for the home the player stands at. */
export interface HomeView {
  readonly home: Home;
  readonly owned: boolean;
  readonly buy: BuyCheck;
  readonly startHere: boolean;
  readonly cash: number;
  /** Goods in the home pantry (shared by all homes), its size, and tea + spices carried. */
  readonly pantry: number;
  readonly pantryMax: number;
  readonly carried: number;
}

/** Lying low at the door: running (seconds left), or how the last try ended. `id` changes with every new state. */
export type LieLowState =
  | { readonly id: number; readonly kind: 'lying'; readonly left: number }
  | { readonly id: number; readonly kind: 'clear' | 'seen' | 'left' };
export const lieLowStore = createStore<{ state: LieLowState | null }>(() => ({ state: null }));

/** The panel's door into the module (set while bound). */
export const homeCommands: {
  view: () => HomeView | null;
  buy: () => BuyCheck;
  rest: (until: 'morning' | 'evening') => boolean;
  toggleStart: () => void;
  stock: () => void;
} = {
  view: () => null,
  buy: () => 'owned',
  rest: () => false,
  toggleStart: () => undefined,
  stock: () => undefined,
};

/**
 * Backlog G13: three homes for sale. At your own door: rest until morning or evening (full health, saved), choose
 * it as the Continue start, and while wanted and unseen lie low there for a few seconds to lose the heat.
 */
export default function createHomes(): FeatureModule<Pantry> {
  let host: ModuleHost<Pantry> | null = null;
  let spots: StreetSpots | null = null;
  /** The home whose door the player stands at (place / prompt), or -1. */
  let at = -1;
  /** The home the open panel is about. */
  let panelHome = -1;
  let lying: { home: number; left: number } | null = null;
  let lieId = 0;
  /** A home was bought in the (pausing) panel: the coin plays once the game runs again. */
  let paid = false;
  const own = new Color(OWN_COLOR);
  const sale = new Color(SALE_COLOR);

  const owned = (h: ModuleHost, i: number): boolean => {
    const home = HOMES[i];
    return home !== undefined && h.hasFound(homeKey(home.id));
  };
  const tintOwned = (h: ModuleHost): void => {
    for (let i = 0; i < HOMES.length; i++) spots?.setRingColor(i, owned(h, i) ? own : sale);
  };
  const setLie = (s: LieLowState | null): void => lieLowStore.setState({ state: s });
  const doorAt = (x: number, y: number, z: number): number =>
    spots && host && !host.quietAt(x, z) ? spots.at(x, y, z, HOME_TUNING.reach) : -1;

  return {
    id: 'homes',
    save: { schema: PantrySchema, initial: { pantry: 0 } },
    bind(h) {
      host = h;
      spots?.dispose();
      spots = new StreetSpots(h, h.root, 'homes', HOMES, signGeometry(), HOME_TUNING, SALE_COLOR);
      tintOwned(h);
      homeCommands.view = () => {
        const home = HOMES[panelHome];
        if (!home) return null;
        const mine = owned(h, panelHome);
        return {
          home,
          owned: mine,
          buy: canBuy(home, mine, h.level(), h.cash()),
          startHere: h.stat('homeStart') === panelHome + 1,
          cash: h.cash(),
          pantry: h.slice().pantry,
          pantryMax: HOSPITALITY.pantryMax,
          carried: carriedGoods.held().spices + carriedGoods.held().tea_pack,
        };
      };
      homeCommands.buy = () => {
        const home = HOMES[panelHome];
        if (!home) return 'owned';
        const check = canBuy(home, owned(h, panelHome), h.level(), h.cash());
        if (check !== 'ok') return check;
        if (!h.spend(home.price)) return 'poor';
        h.markFound(homeKey(home.id));
        paid = true;
        spots?.setRingColor(panelHome, own);
        h.saveNow();
        return 'ok';
      };
      homeCommands.rest = (until) => {
        if (!owned(h, panelHome)) return false;
        h.setHour(restHour(until));
        const n = h.needs();
        if (n.health < n.maxHealth) h.heal(n.maxHealth - n.health);
        const fed = pantryRest(h.slice().pantry);
        if (fed.armor > 0) {
          h.addArmor(fed.armor);
          h.setSlice({ pantry: fed.pantry });
          h.notify('home.pantryRest', { armor: fed.armor });
        }
        h.record('nights', 1);
        h.saveNow();
        return true;
      };
      homeCommands.stock = () => {
        if (!owned(h, panelHome)) return;
        const r = stockPantry(h.slice().pantry, carriedGoods.held());
        carriedGoods.set(r.held);
        h.setSlice({ pantry: r.pantry });
      };
      homeCommands.toggleStart = () => {
        if (!owned(h, panelHome)) return;
        h.setStat('homeStart', h.stat('homeStart') === panelHome + 1 ? 0 : panelHome + 1);
      };
    },
    step(dt, w) {
      if (paid && host) {
        paid = false;
        host.sound('coin');
      }
      if (!spots || !host) return;
      spots.step(dt, w.x, w.z);
      if (!lying) return;
      if (w.mode !== 'foot' || doorAt(w.x, w.y, w.z) !== lying.home) {
        lying = null;
        setLie({ id: ++lieId, kind: 'left' });
        return;
      }
      lying.left -= dt;
      if (lying.left > 0) {
        const left = Math.ceil(lying.left);
        const s = lieLowStore.getState().state;
        if (s?.kind !== 'lying' || s.left !== left) setLie({ id: lieId, kind: 'lying', left });
        return;
      }
      lying = null;
      setLie({ id: ++lieId, kind: host.clearHeatIfUnseen() ? 'clear' : 'seen' });
    },
    place(w) {
      at = doorAt(w.x, w.y, w.z);
      if (at < 0 || !host) return null;
      return { kind: 'home', labelKey: owned(host, at) ? 'home.inviteOwn' : 'home.inviteSale' };
    },
    usePlace() {
      if (at < 0 || !host) return;
      panelHome = at;
      host.openPanel('home');
    },
    prompt(w) {
      if (!host || w.heat <= 0 || lying) return null;
      const i = doorAt(w.x, w.y, w.z);
      return i >= 0 && owned(host, i) ? { labelKey: 'home.lieLowPrompt', beforeCar: true } : null;
    },
    interact(w) {
      if (!host) return false;
      const i = doorAt(w.x, w.y, w.z);
      if (i < 0 || !owned(host, i)) return false;
      const heat = host.heat();
      const check = canLieLow(heat.level, heat.searching);
      if (check === 'notWanted') return false;
      if (check === 'seen') {
        setLie({ id: ++lieId, kind: 'seen' });
        return true;
      }
      lying = { home: i, left: HOME_TUNING.lieLowSeconds };
      setLie({ id: ++lieId, kind: 'lying', left: Math.ceil(lying.left) });
      return true;
    },
    startPoint() {
      if (!host) return null;
      const i = host.stat('homeStart') - 1;
      const home = HOMES[i];
      if (!home || !owned(host, i)) return null;
      return host.toWorld(home.lat, home.lon);
    },
    blips(out) {
      if (!spots || !host) return;
      for (let i = 0; i < HOMES.length; i++) {
        const p = spots.where(i);
        if (p) out.push({ x: p.x, z: p.z, color: owned(host, i) ? OWN_COLOR : SALE_COLOR, shape: 'diamond' });
      }
    },
    sync() {
      lying = null;
      setLie(null);
      if (host) tintOwned(host);
    },
    dispose() {
      spots?.dispose();
      spots = null;
      host = null;
      homeCommands.view = () => null;
    },
  };
}
