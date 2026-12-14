import { MOD_KINDS, WORKSHOP, type CarMods, type ModKind, type Workshop } from '../../content/workshop';

/** Price (IQD) to bring a car at `condition` back to 100; 0 when there is nothing to repair. */
export function repairPrice(condition: number, w: Workshop = WORKSHOP): number {
  const missing = Math.ceil(100 - Math.min(100, Math.max(0, condition)));
  return missing <= 0 ? 0 : Math.max(w.repairMin, missing * w.repairPerPoint);
}

export type ResprayQuote = { refused: 'seen' } | { refused: null; price: number; clearsHeat: boolean };

/** A respray: plain when not wanted; double and heat-clearing while the police search; refused while they see you. */
export function resprayQuote(heat: { level: number; searching: boolean }, w: Workshop = WORKSHOP): ResprayQuote {
  if (heat.level <= 0) return { refused: null, price: w.respray, clearsHeat: false };
  if (!heat.searching) return { refused: 'seen' };
  return { refused: null, price: w.respray * w.wantedFactor, clearsHeat: true };
}

/** The paints on the shelf for this car (its class must have the livery), with the level each still needs. */
export function paintsFor(
  level: number,
  classLiveries: readonly string[],
  w: Workshop = WORKSHOP,
): ReadonlyArray<{ id: string; locked: boolean; level: number }> {
  return w.paints
    .filter((p) => classLiveries.includes(p.id))
    .map((p) => ({ id: p.id, level: p.level, locked: level < p.level }));
}

type Offer = { readonly id: string | number; readonly level: number; readonly price: number };

/** The shelf of one kind of extra, with the level each still needs. */
export function modShelf(
  kind: ModKind,
  level: number,
  w: Workshop = WORKSHOP,
): ReadonlyArray<Offer & { locked: boolean }> {
  const shelf: readonly Offer[] = w.mods[kind];
  return shelf.map((o) => ({ ...o, locked: level < o.level }));
}

export interface ModsQuote {
  /** Sum of the changed extras' prices (IQD). */
  price: number;
  changed: boolean;
  /** A changed extra is above the player's level, or not on the shelf at all: it cannot be fitted. */
  locked: boolean;
}

/** What fitting `preview` on a car wearing `fitted` costs: only the extras that change are paid for. */
export function modsQuote(fitted: CarMods, preview: CarMods, level: number, w: Workshop = WORKSHOP): ModsQuote {
  let price = 0;
  let changed = false;
  let locked = false;
  for (const kind of MOD_KINDS) {
    if (preview[kind] === fitted[kind]) continue;
    changed = true;
    const shelf: readonly Offer[] = w.mods[kind];
    const o = shelf.find((x) => x.id === preview[kind]);
    if (!o || level < o.level) locked = true;
    else price += o.price;
  }
  return { price, changed, locked };
}
