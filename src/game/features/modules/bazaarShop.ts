import {
  SHOP_GOODS,
  ShopHeldSchema,
  buyShopGood,
  type ShopGoodId,
  type ShopHeld,
  type ShopResult,
} from '../../../content/bazaarShop';
import { ERBIL_INTERIORS, interiorOpen, type InteriorKind } from '../../../content/interiors';
import type { ModuleHost } from '../host';
import type { FeatureModule } from '../module';

/** How close (m) to the counter spot the player stands for the B prompt. */
const SPOT_REACH = 1.6;
const BLIP_COLOR = '#b5532a';
/** Free-roam shop rooms (the story's shop is a mission room with nothing for sale). */
const SHOP_KEYS = new Set(ERBIL_INTERIORS.filter((d) => d.kind === 'shop').map((d) => d.nameKey));

/** What the shop panel shows; read when the panel opens and after each sale. */
export interface BazaarShopView {
  readonly cash: number;
  readonly health: number;
  readonly maxHealth: number;
  readonly held: ShopHeld;
  readonly closed: boolean;
}

/** The panel's door into the module (set while bound). */
export const bazaarShopCommands: {
  view: () => BazaarShopView;
  buy: (id: ShopGoodId) => ShopResult | null;
  roomKey: string | null;
} = {
  view: () => ({ cash: 0, health: 0, maxHealth: 100, held: { spices: 0, tea_pack: 0 }, closed: false }),
  buy: () => null,
  roomKey: null,
};

/** The carried goods for other features (gifts, the home pantry, guest rides); none while the shop is unbound. */
export const carriedGoods: { held: () => ShopHeld; set: (held: ShopHeld) => void } = {
  held: () => ({ spices: 0, tea_pack: 0 }),
  set: () => {
    throw new Error('carried goods changed while the bazaar shop is unbound');
  },
};

/** The bazaar spice-and-sweets shop: B at the counter opens the goods; sweets heal, spices and tea are carried. */
export default function createBazaarShop(): FeatureModule<ShopHeld> {
  let host: ModuleHost<ShopHeld> | null = null;
  const doors: Array<{ x: number; z: number; kind: InteriorKind }> = [];
  return {
    id: 'bazaarShop',
    placeIndoors: true,
    save: { schema: ShopHeldSchema, initial: { spices: 0, tea_pack: 0 } },
    bind(h) {
      host = h;
      carriedGoods.held = () => h.slice();
      carriedGoods.set = (held) => h.setSlice(held);
      bazaarShopCommands.view = () => {
        const n = h.needs();
        const closed = !interiorOpen({ hours: 'shop' }, h.hour());
        return { cash: h.cash(), health: n.health, maxHealth: n.maxHealth, held: h.slice(), closed };
      };
      bazaarShopCommands.buy = (id) => {
        const good = SHOP_GOODS.find((g) => g.id === id);
        if (!good) throw new Error(`unknown shop good ${id}`);
        const n = h.needs();
        const r = buyShopGood(h.cash(), n.health, n.maxHealth, h.slice(), h.hour(), good);
        if (!r.ok) return r;
        if (!h.spend(r.paid)) return { ok: false, reason: 'poor' };
        if (r.health > n.health) h.heal(r.health - n.health);
        h.setSlice(r.held);
        h.sound('coin');
        return r;
      };
    },
    place(w) {
      if (!host || w.mode !== 'foot' || w.heat > 0) return null;
      const at = host.interiorSpotNear(w.x, w.y, w.z, SPOT_REACH);
      if (at?.kind !== 'shop' || at.spot !== 'counter' || !SHOP_KEYS.has(at.nameKey)) return null;
      bazaarShopCommands.roomKey = at.nameKey;
      return { kind: 'bazaarShop', labelKey: 'bazaarShop.invite' };
    },
    usePlace() {
      host?.openPanel('bazaarShop');
    },
    blips(out) {
      if (!host) return;
      doors.length = 0;
      host.openInteriorDoors(doors);
      for (const d of doors) if (d.kind === 'shop') out.push({ x: d.x, z: d.z, color: BLIP_COLOR, shape: 'square' });
    },
    dispose() {
      host = null;
      bazaarShopCommands.buy = () => null;
      carriedGoods.held = () => ({ spices: 0, tea_pack: 0 });
      carriedGoods.set = () => {
        throw new Error('carried goods changed while the bazaar shop is unbound');
      };
    },
  };
}
