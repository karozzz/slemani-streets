import { BufferGeometry, Float32BufferAttribute } from 'three/webgpu';
import { FOOD_TUNING } from '../../content/food';
import { CROWD_MOTION } from '../../content/pedestrians';
import { ADS, TRADES, WORLD_SIGNS, type Trade, type WorldSignsConfig } from '../../content/worldSigns';
import { hash32, mulberry32, type ForcedSign, type Rng, type WorldSign } from './dressingPlacement';

/** An atlas entry's place on the grid, in cells (row 0 at the top of the canvas). */
export interface AtlasRect {
  readonly col: number;
  readonly row: number;
  readonly cols: number;
  readonly rows: number;
}

export interface AtlasLayout {
  readonly cols: number;
  readonly rows: number;
  readonly rects: ReadonlyMap<string, AtlasRect>;
}

export interface AtlasItem {
  readonly id: string;
  readonly cols: number;
  readonly rows: number;
}

export const tradeItem = (trade: Trade, palette: number): string => `trade:${trade}:${palette}`;
export const adItem = (ad: (typeof ADS)[number]): string => `ad:${ad}`;
export const plateItem = (i: number): string => `plate:${i}`;

/** Every atlas entry, biggest first so the shelves pack tight: billboards, one per trade × palette, then plates. */
export function atlasItems(cfg: WorldSignsConfig = WORLD_SIGNS): AtlasItem[] {
  const [bc, br] = cfg.atlas.billboardCells;
  const [tc, tr] = cfg.atlas.tradeCells;
  const [pc, pr] = cfg.atlas.plateCells;
  return [
    ...ADS.map((ad) => ({ id: adItem(ad), cols: bc, rows: br })),
    ...TRADES.flatMap((t) => cfg.palettes.map((_, p) => ({ id: tradeItem(t, p), cols: tc, rows: tr }))),
    ...Array.from({ length: cfg.plates.count }, (_, i) => ({ id: plateItem(i), cols: pc, rows: pr })),
  ];
}

/** GPU bytes of the atlas (RGBA8), without and with its mip chain (+1/3). */
export function atlasBytes(layout: AtlasLayout = SIGN_LAYOUT, cfg: WorldSignsConfig = WORLD_SIGNS) {
  const base = layout.cols * cfg.atlas.cellPx[0] * layout.rows * cfg.atlas.cellPx[1] * 4;
  return { base, mipmapped: Math.round((base * 4) / 3) };
}

/**
 * Clock hours [opens, closes) a sign is lit: billboards always, food trades like the food stalls (open from
 * `opensAt` through midnight to `closedFrom`), every other shop `CROWD_MOTION.shopHours`.
 */
export function signHours(item: string, cfg: WorldSignsConfig = WORLD_SIGNS): readonly [number, number] {
  const [kind, trade] = item.split(':');
  if (kind !== 'trade') return [0, 24];
  if (cfg.foodTrades.some((t) => t === trade)) return [FOOD_TUNING.opensAt, FOOD_TUNING.closedFrom];
  return CROWD_MOTION.shopHours;
}

/** Whether a sign with `hours` is lit at `hour`; hours that wrap midnight (opens > closes) stay open across it. */
export function signOpen(hours: readonly [number, number], hour: number): boolean {
  const [from, to] = hours;
  return from <= to ? hour >= from && hour < to : hour >= from || hour < to;
}

/** Shelf packing on a grid `cols` wide: items fill rows left to right, a row is as tall as its tallest item. */
export function layoutAtlas(items: readonly AtlasItem[], cols: number): AtlasLayout {
  const rects = new Map<string, AtlasRect>();
  let col = 0;
  let row = 0;
  let shelf = 0;
  for (const it of items) {
    if (it.cols > cols) throw new Error(`atlas item "${it.id}" is ${it.cols} cells wide, atlas only ${cols}`);
    if (rects.has(it.id)) throw new Error(`atlas item "${it.id}" listed twice`);
    if (col + it.cols > cols) {
      row += shelf;
      col = 0;
      shelf = 0;
    }
    rects.set(it.id, { col, row, cols: it.cols, rows: it.rows });
    col += it.cols;
    shelf = Math.max(shelf, it.rows);
  }
  return { cols, rows: row + shelf, rects };
}

export const SIGN_LAYOUT = layoutAtlas(atlasItems(), WORLD_SIGNS.atlas.cols);

/** Texels sampled in from each region edge: its outer ring is a gutter, so filtering never reaches the neighbour. */
export const ATLAS_GUTTER_PX = 2;

/**
 * Texture-space rectangle [u0, v0, u1, v1] of an entry, inset by the gutter (v up: the canvas texture is flipped on
 * upload). The painter fills every region to its edge, so the gutter carries the region's own edge colour.
 */
export function uvRect(
  layout: AtlasLayout,
  id: string,
  cellPx: readonly [number, number] = WORLD_SIGNS.atlas.cellPx,
): readonly [number, number, number, number] {
  const r = layout.rects.get(id);
  if (!r) throw new Error(`no atlas item "${id}"`);
  const gu = ATLAS_GUTTER_PX / (layout.cols * cellPx[0]);
  const gv = ATLAS_GUTTER_PX / (layout.rows * cellPx[1]);
  return [
    r.col / layout.cols + gu,
    1 - (r.row + r.rows) / layout.rows + gv,
    (r.col + r.cols) / layout.cols - gu,
    1 - r.row / layout.rows - gv,
  ];
}

/**
 * A weighted trade not yet on this block (`used`, updated); once every trade is used the block starts over, so a
 * long frontage repeats only after showing them all.
 */
export function pickTrade(rnd: Rng, weights: Readonly<Record<Trade, number>>, used: Set<Trade>): Trade {
  if (used.size >= TRADES.length) used.clear();
  const open = TRADES.filter((t) => !used.has(t));
  let r = rnd() * open.reduce((s, t) => s + weights[t], 0);
  let out = open[open.length - 1] ?? 'shop';
  for (const t of open) {
    r -= weights[t];
    if (r < 0) {
      out = t;
      break;
    }
  }
  used.add(out);
  return out;
}

/** The bay (sign spot) nearest (x, z) within `radius` metres, or null. */
export function nearestBay<T extends { readonly sign: { readonly x: number; readonly z: number } }>(
  bays: readonly T[],
  x: number,
  z: number,
  radius: number,
): T | null {
  let best: T | null = null;
  let bestD = radius * radius;
  for (const b of bays) {
    const d = (b.sign.x - x) ** 2 + (b.sign.z - z) ** 2;
    if (d <= bestD) {
      best = b;
      bestD = d;
    }
  }
  return best;
}

/** An awning bay's sign spot and the index of the sign already on it in the chunk's list (-1: none). */
export interface SignBay {
  readonly sign: WorldSign;
  readonly at: number;
}

/**
 * Puts each forced shop's trade sign on the nearest bay within `radius`, replacing a random sign there. Only the
 * chunk whose square [origin, origin + size) holds the shop does it, so a shop is signed once.
 */
export function forceSigns(
  signs: WorldSign[],
  bays: readonly SignBay[],
  forced: readonly ForcedSign[],
  originX: number,
  originZ: number,
  size: number,
  radius: number,
): void {
  for (const f of forced) {
    if (f.x < originX || f.x >= originX + size || f.z < originZ || f.z >= originZ + size) continue;
    const bay = nearestBay(bays, f.x, f.z, radius);
    if (!bay) continue;
    const sign = { ...bay.sign, item: tradeItem(f.trade, 0) };
    if (bay.at >= 0) signs[bay.at] = sign;
    else signs.push(sign);
  }
}

/** The digits on fictional plate `i`: a two-digit series and a five-digit number, stable per index. */
export function plateNumber(i: number): string {
  const rnd = mulberry32(hash32(`plate:${i}`));
  return `${10 + Math.floor(rnd() * 90)} ${10000 + Math.floor(rnd() * 90000)}`;
}

/** One quad per sign (chunk-local positions), facing the street, textured from the atlas entry. */
export function signGeometry(
  signs: readonly WorldSign[],
  originX: number,
  originZ: number,
  layout: AtlasLayout = SIGN_LAYOUT,
): BufferGeometry | null {
  if (signs.length === 0) return null;
  const pos: number[] = [];
  const nrm: number[] = [];
  const uv: number[] = [];
  const hours: number[] = [];
  const index: number[] = [];
  for (const s of signs) {
    // Right-hand direction for a viewer facing the sign (looking along -n), so text reads left to right.
    const rx = s.nz;
    const rz = -s.nx;
    const [u0, v0, u1, v1] = uvRect(layout, s.item);
    const [from, to] = signHours(s.item);
    const base = pos.length / 3;
    for (const [u, v] of [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ] as const) {
      const a = (u * 2 - 1) * s.halfW;
      pos.push(s.x - originX + rx * a, s.y + (v * 2 - 1) * s.halfH, s.z - originZ + rz * a);
      nrm.push(s.nx, 0, s.nz);
      uv.push(u ? u1 : u0, v ? v1 : v0);
      hours.push(from, to);
    }
    index.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  // Per-sign opening hours (merged quads, so a vertex attribute plays the instance attribute): see `signOpen`.
  g.setAttribute('signHours', new Float32BufferAttribute(hours, 2));
  g.setIndex(index);
  return g;
}
