import type { StreetDressingConfig } from '../../content/streetDressing';
import type { NoWeaponZone } from '../combat/noWeaponZones';
import {
  Path,
  emptyPlan,
  hash32,
  mulberry32,
  poleCollider,
  pointsOf,
  streetInFront,
  type DressEdge,
  type DressingPlan,
  type PlanInput,
  type Rgb,
  type Rng,
  type SegmentGrid,
} from './dressingPlacement';
import { at, box, darker, siteHeight, type Env, type Frame } from './streetProps';
import { ADS, WORLD_SIGNS, type Trade } from '../../content/worldSigns';
import { adItem, forceSigns, pickTrade, tradeItem, type SignBay } from './worldSigns';

/**
 * Lived-in clutter (docs/street-dressing.md, "Clutter"): roof kit on flat roofs (dishes, AC condensers, water tanks,
 * solar heaters, generator boxes), AC units on street walls, shop awnings and shutters on main streets, power poles
 * with sagging cables on side streets — all merged into the chunk's solid mesh — and light sidewalk props (bins,
 * vendor carts, plastic chairs at tea carts, potted trees) kept as separate instances. Pure and deterministic in the
 * world positions; nothing goes near protected zones and every sidewalk prop leaves `minClear` of the sidewalk free.
 */

export const LIGHT_KINDS = ['bin', 'fruitCart', 'teaCart', 'cornCart', 'chair', 'pottedTree'] as const;
export type LightKind = (typeof LIGHT_KINDS)[number];

/** A light prop standing at (x, y, z); local +z (its back) turned to `yaw` (towards the buildings). */
export interface LightProp {
  readonly kind: LightKind;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw: number;
  readonly tint: Rgb;
}

/** Half length along the street, half depth across it, height. */
export const LIGHT_SIZE: Record<LightKind, readonly [number, number, number]> = {
  bin: [0.3, 0.3, 1.0],
  fruitCart: [0.85, 0.45, 1.2],
  teaCart: [0.6, 0.4, 1.4],
  cornCart: [0.5, 0.4, 1.1],
  chair: [0.23, 0.23, 0.82],
  pottedTree: [0.32, 0.32, 1.9],
};

const ORIGIN: Frame = { cx: 0, cz: 0, y: 0, tx: 1, tz: 0, nx: 0, nz: 1 };

function pick<T>(list: readonly T[], rnd: Rng): T {
  return list[Math.floor(rnd() * list.length) % list.length] as T;
}

function weighted(weights: readonly number[], rnd: Rng): number {
  const total = weights.reduce((a, b) => a + b, 0);
  let r = rnd() * total;
  for (let i = 0; i < weights.length; i++) {
    r -= weights[i] ?? 0;
    if (r < 0) return i;
  }
  return weights.length - 1;
}

function quiet(avoid: readonly NoWeaponZone[], x: number, z: number, margin: number): boolean {
  return avoid.some((q) => Math.hypot(x - q.x, z - q.z) < q.r + margin);
}

function cyl(plan: DressingPlan, f: Frame, a: number, l: number, y: number, r: number, h: number, c: Rgb): void {
  const p = at(f, a, l);
  plan.cylinders.push({ x: p.x, y: f.y + y, z: p.z, radius: r, height: h, sides: 8, color: c, band: null });
}

/** A plate tilted along the frame's street axis, from (a0, y0) up to (a1, y1). */
function plate(
  plan: DressingPlan,
  f: Frame,
  a0: number,
  a1: number,
  l: number,
  half: number,
  y0: number,
  y1: number,
  c: Rgb,
): void {
  const p0 = at(f, a0, l);
  const p1 = at(f, a1, l);
  plan.prisms.push({
    x0: p0.x,
    y0: f.y + y0,
    z0: p0.z,
    x1: p1.x,
    y1: f.y + y1,
    z1: p1.z,
    half,
    height: 0.05,
    below: 0,
    top: c,
    side: c,
    capStart: true,
    capEnd: true,
  });
}

// ── Light-prop models (local frame, built once per kind) ──────────────────────────────────────────

const WHITE: Rgb = [0.92, 0.92, 0.9];
const WOOD: Rgb = [0.5, 0.33, 0.18];
const STEEL: Rgb = [0.7, 0.72, 0.74];
const DARK: Rgb = [0.08, 0.08, 0.08];

/** The model of one light-prop kind at the origin (+z = back, towards the buildings); colours are pre-tint. */
export function lightPropPlan(kind: LightKind): DressingPlan {
  const plan = emptyPlan();
  const f = ORIGIN;
  switch (kind) {
    case 'bin':
      cyl(plan, f, 0, 0, 0, 0.28, 0.92, WHITE);
      cyl(plan, f, 0, 0, 0.92, 0.3, 0.08, darker(WHITE, 0.7));
      break;
    case 'chair':
      box(plan, f, 0, 0, 0.22, 0.22, 0.42, 0.04, WHITE, WHITE);
      for (const a of [-0.19, 0.19])
        for (const l of [-0.19, 0.19]) box(plan, f, a, l, 0.02, 0.02, 0, 0.42, WHITE, WHITE);
      box(plan, f, 0, 0.21, 0.21, 0.02, 0.46, 0.36, WHITE, WHITE);
      break;
    case 'pottedTree':
      cyl(plan, f, 0, 0, 0, 0.3, 0.55, [0.72, 0.38, 0.22]);
      cyl(plan, f, 0, 0, 0.55, 0.05, 0.6, [0.35, 0.24, 0.14]);
      plan.blobs.push({ x: 0, y: 1.45, z: 0, rx: 0.45, ry: 0.5, rz: 0.45, color: [0.18, 0.36, 0.14], seed: 7 });
      break;
    case 'fruitCart':
    case 'cornCart':
    case 'teaCart': {
      const [hA, hL] = LIGHT_SIZE[kind];
      const body = kind === 'teaCart' ? STEEL : WOOD;
      for (const a of [-hA * 0.6, hA * 0.6]) box(plan, f, a, 0, 0.18, 0.04, 0, 0.36, DARK, DARK);
      box(plan, f, 0, 0, hA - 0.1, hL, 0.3, 0.12, darker(body, 0.8), body);
      box(plan, f, 0, 0, hA - 0.05, hL - 0.05, 0.42, 0.4, body, darker(body, 0.85));
      box(plan, f, -hA + 0.02, 0, 0.02, hL - 0.1, 0.82, 0.25, darker(body, 0.7), darker(body, 0.7));
      if (kind === 'fruitCart') {
        const fruit: Rgb[] = [
          [0.9, 0.45, 0.08],
          [0.75, 0.1, 0.08],
          [0.45, 0.65, 0.15],
          [0.9, 0.8, 0.2],
        ];
        fruit.forEach((c, i) =>
          plan.blobs.push({
            x: -hA * 0.6 + i * hA * 0.4,
            y: 0.88,
            z: 0,
            rx: 0.2,
            ry: 0.1,
            rz: hL - 0.1,
            color: c,
            seed: i,
          }),
        );
      } else if (kind === 'cornCart') {
        box(plan, f, 0, 0, hA - 0.12, hL - 0.12, 0.82, 0.06, DARK, DARK);
        for (let i = 0; i < 4; i++)
          box(plan, f, -0.3 + i * 0.2, 0, 0.03, 0.12, 0.88, 0.05, [0.95, 0.78, 0.2], [0.95, 0.78, 0.2]);
      } else {
        cyl(plan, f, 0.2, 0, 0.82, 0.16, 0.42, STEEL);
        cyl(plan, f, 0.2, 0, 1.24, 0.06, 0.12, DARK);
        for (let i = 0; i < 4; i++) cyl(plan, f, -0.4 + i * 0.1, -0.2, 0.82, 0.03, 0.08, [0.75, 0.3, 0.1]);
      }
      break;
    }
  }
  return plan;
}

// ── Roof kit ──────────────────────────────────────────────────────────────────────────────────────

function roofItem(
  plan: DressingPlan,
  f: Frame,
  kind: number,
  cfg: StreetDressingConfig['clutter']['roof'],
  rnd: Rng,
): void {
  switch (kind) {
    case 0: // satellite dish on a short post
      cyl(plan, f, 0, 0, 0, 0.04, 0.8, cfg.metalColor);
      plate(plan, f, -0.32, 0.25, 0, 0.38, 0.55, 1.15, cfg.dishColor);
      break;
    case 1: // AC condenser
      box(plan, f, 0, 0, 0.42, 0.18, 0.05, 0.6, cfg.metalColor, darker(cfg.dishColor, 0.95));
      break;
    case 2: // water tank on a stand
      box(plan, f, 0, 0, 0.5, 0.5, 0, 0.3, cfg.metalColor, darker(cfg.metalColor, 0.7));
      cyl(plan, f, 0, 0, 0.3, 0.5, 1.0, pick(cfg.tankColors, rnd));
      break;
    case 3: // solar water heater: tilted collector with its tank on top
      plate(plan, f, -0.9, 0.7, 0, 0.55, 0.3, 1.1, cfg.panelColor);
      box(plan, f, 0.85, 0, 0.18, 0.6, 1.0, 0.36, cfg.dishColor, darker(cfg.dishColor, 0.85));
      box(plan, f, 0.75, 0, 0.04, 0.5, 0, 1.0, cfg.metalColor, cfg.metalColor);
      break;
    default: {
      // generator box
      const c = pick(cfg.generatorColors, rnd);
      box(plan, f, 0, 0, 0.55, 0.38, 0, 0.85, darker(c, 0.9), c);
    }
  }
}

function* planRoofs(input: PlanInput, plan: DressingPlan, room: () => boolean): Generator<void, void> {
  const roofs = input.roofs;
  if (!roofs) return;
  const cfg = input.config.clutter;
  const r = cfg.roof;
  const avoid = input.avoid ?? [];
  for (let t = 0; t + 8 < roofs.length && room(); t += 9) {
    const ax = roofs[t] ?? 0;
    const ay = roofs[t + 1] ?? 0;
    const az = roofs[t + 2] ?? 0;
    const ux = (roofs[t + 3] ?? 0) - ax;
    const uy = (roofs[t + 4] ?? 0) - ay;
    const uz = (roofs[t + 5] ?? 0) - az;
    const vx = (roofs[t + 6] ?? 0) - ax;
    const vy = (roofs[t + 7] ?? 0) - ay;
    const vz = (roofs[t + 8] ?? 0) - az;
    if (t % 1800 === 0) yield;
    const cx = uy * vz - uz * vy;
    const cy = uz * vx - ux * vz;
    const cz = ux * vy - uy * vx;
    const len = Math.hypot(cx, cy, cz);
    const area = len / 2;
    if (area < r.minArea || Math.abs(cy) / len < r.minNormalY) continue;
    const gx = ax + (ux + vx) / 3;
    const gz = az + (uz + vz) / 3;
    if (quiet(avoid, gx, gz, cfg.zoneMargin)) continue;
    const rnd = mulberry32(hash32(`roof:${Math.round(gx * 10)}:${Math.round(gz * 10)}`));
    const expected = (area / 100) * r.per100m2;
    const n = Math.min(r.maxPerRoof, Math.floor(expected + rnd()));
    const el = Math.hypot(ux, uz) || 1;
    const tx = ux / el;
    const tz = uz / el;
    for (let i = 0; i < n && room(); i++) {
      let p = rnd();
      let q = rnd();
      if (p + q > 1) {
        p = 1 - p;
        q = 1 - q;
      }
      // Pulled towards the centroid so nothing hangs over the roof's edge.
      const k = 0.55;
      const s = (1 / 3) * (1 - k) + p * k;
      const w = (1 / 3) * (1 - k) + q * k;
      const f: Frame = {
        cx: ax + ux * s + vx * w,
        cz: az + uz * s + vz * w,
        y: ay + uy * s + vy * w,
        tx,
        tz,
        nx: -tz,
        nz: tx,
      };
      roofItem(plan, f, weighted(r.weights, rnd), r, rnd);
    }
  }
}

// ── Walls: shopfronts and AC units ────────────────────────────────────────────────────────────────

function* planWalls(env: Env, room: () => boolean): Generator<void, void> {
  const { input, plan, roads } = env;
  const walls = input.walls;
  if (!walls) return;
  const cfg = input.config.clutter;
  const sf = cfg.shopfront;
  const avoid = input.avoid ?? [];
  const shopEdges = input.nearbyEdges.filter((e) => sf.classes.includes(e.cls));
  const seen = new Set<string>();
  const ws = WORLD_SIGNS;
  const [cellW, cellH] = ws.atlas.cellPx;
  const [boardCols, boardRows] = ws.atlas.billboardCells;
  // Trades already shown on each street (a block's frontage), so neighbouring shops differ.
  const blockTrades = new Map<DressEdge, Set<Trade>>();
  let boards = 0;
  // Every awning bay's sign spot (with the index of its sign, or -1), for the forced shop signs after the loop.
  const signBays: SignBay[] = [];
  const { positions, normals } = walls;
  for (let t = 0; t * 9 < positions.length && room(); t++) {
    const nx = normals[t * 2] ?? 0;
    const nz = normals[t * 2 + 1] ?? 0;
    const tx = -nz;
    const tz = nx;
    if (t % 200 === 0) yield;
    const ox = positions[t * 9] ?? 0;
    const oz = positions[t * 9 + 2] ?? 0;
    let s0 = Infinity;
    let s1 = -Infinity;
    let y1 = -Infinity;
    for (let k = 0; k < 3; k++) {
      const x = positions[t * 9 + k * 3] ?? 0;
      const z = positions[t * 9 + k * 3 + 2] ?? 0;
      const s = (x - ox) * tx + (z - oz) * tz;
      s0 = Math.min(s0, s);
      s1 = Math.max(s1, s);
      y1 = Math.max(y1, positions[t * 9 + k * 3 + 1] ?? 0);
    }
    const wall = s1 - s0;
    if (wall < sf.minWall) continue;
    const sc = (s0 + s1) / 2;
    const x = ox + tx * sc;
    const z = oz + tz * sc;
    // The two triangles of one wall quad share their centre line: dress each wall once.
    const key = `${Math.round(x * 2)}:${Math.round(z * 2)}:${Math.round(nx * 8)}:${Math.round(nz * 8)}`;
    // Cheap grid test first: most walls face a back yard, not a street.
    const near = seen.has(key) ? null : roads.nearest(x, z, sf.streetReach);
    if (!near || quiet(avoid, x, z, cfg.zoneMargin)) continue;
    seen.add(key);
    const rnd = mulberry32(hash32(`wall:${key}`));
    // Signs draw from their own stream so adding them leaves the awning layout as it was.
    const signRnd = mulberry32(hash32(`sign:${key}`));
    const shopGround = streetInFront(x, z, nx, nz, shopEdges, sf.streetReach);
    const ground = shopGround ?? streetInFront(x, z, nx, nz, input.nearbyEdges, sf.streetReach);
    if (ground === null) continue;
    const f: Frame = { cx: x, cz: z, y: ground, tx, tz, nx, nz };
    if (shopGround !== null && y1 - ground > sf.awningTop + 0.5) {
      const bays = Math.max(1, Math.floor(wall / sf.bayWidth));
      const bw = wall / bays;
      for (let b = 0; b < bays; b++) {
        if (rnd() >= sf.awningChance) continue;
        const a = -wall / 2 + bw * (b + 0.5);
        const half = bw / 2 - 0.2;
        const shutter = pick(sf.shutterColors, rnd);
        if (rnd() < sf.shutterChance) box(plan, f, a, 0.04, half, 0.03, -0.1, sf.shutterHeight + 0.1, shutter, shutter);
        box(plan, f, a, 0.13, half, 0.12, sf.shutterHeight, 0.28, shutter, darker(shutter, 0.85));
        const c = pick(sf.awningColors, rnd);
        const p0 = at(f, a, 0.1);
        const p1 = at(f, a, sf.awningDepth);
        const yFront = ground + sf.awningTop - sf.awningDrop;
        plan.prisms.push({
          x0: p0.x,
          y0: ground + sf.awningTop - 0.06,
          z0: p0.z,
          x1: p1.x,
          y1: yFront - 0.06,
          z1: p1.z,
          half,
          height: 0.06,
          below: 0,
          top: c,
          side: c,
          capStart: true,
          capEnd: true,
        });
        box(plan, f, a, sf.awningDepth, half, 0.015, yFront - ground - 0.3, 0.3, c, darker(c, 0.8));
        const halfW = Math.min(half, ((ws.shopSign.maxHeight / 2) * cellW) / cellH);
        const halfH = (halfW * cellH) / cellW;
        const bottom = sf.awningTop + ws.shopSign.gap;
        if (bottom + 2 * halfH < y1 - ground) {
          const p = at(f, a, ws.shopSign.out);
          const spot = { x: p.x, y: ground + bottom + halfH, z: p.z, nx, nz, halfW, halfH, item: '' };
          if (signRnd() < ws.shopSign.chance) {
            let used = blockTrades.get(near.data);
            if (!used) blockTrades.set(near.data, (used = new Set()));
            const trade = pickTrade(signRnd, ws.trades, used);
            plan.signs.push({ ...spot, item: tradeItem(trade, Math.floor(signRnd() * ws.palettes.length)) });
            signBays.push({ sign: spot, at: plan.signs.length - 1 });
          } else signBays.push({ sign: spot, at: -1 });
        }
      }
    }
    const bb = ws.billboard;
    if (
      boards < bb.maxPerChunk &&
      bb.classes.includes(near.data.cls) &&
      wall >= bb.width + 1 &&
      y1 - ground >= bb.minWallHeight &&
      signRnd() < bb.chance
    ) {
      boards++;
      const halfW = bb.width / 2;
      const halfH = (halfW * boardRows * cellH) / (boardCols * cellW);
      const yc = y1 - ground - bb.topGap - halfH;
      box(
        plan,
        f,
        0,
        bb.out / 2,
        halfW + 0.12,
        bb.out / 2 - 0.02,
        yc - halfH - 0.12,
        2 * halfH + 0.24,
        bb.frameColor,
        bb.frameColor,
      );
      const p = at(f, 0, bb.out + 0.01);
      const ad = ADS[Math.floor(signRnd() * ADS.length)] ?? 'tea';
      plan.signs.push({ x: p.x, y: ground + yc, z: p.z, nx, nz, halfW, halfH, item: adItem(ad) });
    }
    const storeys = Math.floor((y1 - ground - 1.2) / cfg.wallAc.storey);
    if (storeys >= 1 && rnd() < cfg.wallAc.chance) {
      const k = 1 + Math.floor(rnd() * storeys);
      const a = (rnd() * 2 - 1) * (wall / 2 - 0.6);
      const ac = cfg.wallAc.color;
      box(plan, f, a, 0.17, 0.4, 0.16, k * cfg.wallAc.storey + 0.4, 0.55, ac, darker(ac, 0.9));
    }
  }
  const { originX, originZ, chunkSize } = input;
  forceSigns(plan.signs, signBays, input.forcedSigns ?? [], originX, originZ, chunkSize, ws.forceRadius);
}

// ── Power lines on side streets ───────────────────────────────────────────────────────────────────

function planPowerLines(env: Env, edge: DressEdge, room: () => boolean): void {
  const { input, plan } = env;
  const cfg = input.config.clutter;
  const pl = cfg.powerLine;
  const path = new Path(pointsOf(edge.points));
  if (path.length < pl.endGap * 2) return;
  const side =
    hash32(`pl:${Math.round((edge.points[0] ?? 0) * 10)}:${Math.round((edge.points[2] ?? 0) * 10)}`) & 1 ? 1 : -1;
  const sw = input.config.sidewalkWidth[edge.cls] ?? 0;
  const n = Math.max(1, Math.round((path.length - pl.endGap * 2) / pl.spacing));
  const poles = input.poles ?? [];
  let last: { x: number; y: number; z: number; nx: number; nz: number } | null = null;
  for (let i = 0; i <= n && room(); i++) {
    const s = pl.endGap + ((path.length - pl.endGap * 2) * i) / n;
    // Slide the pole along the kerb, up to two steps either way, until it clears the lamp posts and trunks.
    let site: { f: Frame; c: { x: number; z: number } } | null = null;
    for (const step of [0, 1, -1, 2, -2]) {
      const p = path.at(Math.min(path.length, Math.max(0, s + step * pl.poleClearance)));
      const nx = -p.dz * side;
      const nz = p.dx * side;
      const hw = edge.width / 2;
      const f: Frame = { cx: p.x + nx * hw, cz: p.z + nz * hw, y: 0, tx: p.dx, tz: p.dz, nx, nz };
      const c = at(f, 0, pl.kerbOffset);
      if (poles.every((q) => Math.hypot(q.x - c.x, q.z - c.z) >= pl.poleClearance + q.halfWid)) {
        site = { f, c };
        break;
      }
    }
    if (!site) {
      last = null;
      continue;
    }
    const { f, c } = site;
    const { nx, nz } = f;
    const r = pl.radius + 0.05;
    const area = { aMin: -r, aMax: r, l0: pl.kerbOffset - r, l1: pl.kerbOffset + r };
    const y = quiet(input.avoid ?? [], c.x, c.z, cfg.zoneMargin)
      ? null
      : siteHeight(env, f, edge, Math.max(sw, 1), area, 0.2, 0.5, area.l1);
    if (y === null) {
      last = null;
      continue;
    }
    plan.cylinders.push({
      x: c.x,
      y,
      z: c.z,
      radius: pl.radius,
      height: pl.height,
      sides: 6,
      color: pl.poleColor,
      band: null,
    });
    const top: Frame = { ...f, y };
    box(plan, top, 0, pl.kerbOffset, 0.05, 0.6, pl.height - 0.45, 0.08, pl.poleColor, pl.poleColor);
    plan.colliders.push({ ...poleCollider(c.x, y, c.z, pl.radius, pl.height), metal: true });
    const here = { x: c.x, y, z: c.z, nx, nz };
    if (last) {
      for (let k = 0; k < pl.cables; k++) {
        const lat = (k - (pl.cables - 1) / 2) * 0.45;
        cable(plan, last, here, lat, pl.height - 0.4, pl.sag, pl.cableColor);
      }
    }
    last = here;
  }
}

/** A sagging cable as four straight pieces between two pole tops, `lat` metres off the poles across the street. */
function cable(
  plan: DressingPlan,
  a: { x: number; y: number; z: number; nx: number; nz: number },
  b: { x: number; y: number; z: number },
  lat: number,
  h: number,
  sag: number,
  color: Rgb,
): void {
  const segs = 4;
  const pt = (t: number): [number, number, number] => [
    a.x + (b.x - a.x) * t + a.nx * lat,
    a.y + h + (b.y - a.y) * t - sag * 4 * t * (1 - t),
    a.z + (b.z - a.z) * t + a.nz * lat,
  ];
  for (let i = 0; i < segs; i++) {
    const [x0, y0, z0] = pt(i / segs);
    const [x1, y1, z1] = pt((i + 1) / segs);
    plan.prisms.push({
      x0,
      y0,
      z0,
      x1,
      y1,
      z1,
      half: 0.012,
      height: 0.024,
      below: 0,
      top: color,
      side: color,
      capStart: false,
      capEnd: false,
    });
  }
}

// ── Light sidewalk props ──────────────────────────────────────────────────────────────────────────

const PROP_KINDS: readonly LightKind[] = ['bin', 'fruitCart', 'teaCart', 'cornCart', 'pottedTree'];

function tintFor(kind: LightKind, cfg: StreetDressingConfig['clutter']['sidewalkProps'], rnd: Rng): Rgb {
  if (kind === 'bin') return pick(cfg.binTints, rnd);
  if (kind === 'chair') return pick(cfg.chairTints, rnd);
  if (kind === 'pottedTree') return [1, 1, 1];
  return pick(cfg.cartTints, rnd);
}

/** Places one light prop with its back `backGap` from the sidewalk's outer edge; false when the site is not free. */
function placeLight(env: Env, f: Frame, edge: DressEdge, sw: number, kind: LightKind, a: number, rnd: Rng): boolean {
  const sp = env.cfg.clutter.sidewalkProps;
  const [hA, hL, h] = LIGHT_SIZE[kind];
  const l = sw - sp.backGap - hL;
  if (l - hL < sp.minClear) return false;
  const area = { aMin: a - hA, aMax: a + hA, l0: l - hL, l1: l + hL };
  const y = siteHeight(env, f, edge, sw, area, sp.dressingClearance, sp.maxSlope, area.l1);
  if (y === null) return false;
  const c = at(f, a, l);
  env.plan.lights.push({ kind, x: c.x, y, z: c.z, yaw: Math.atan2(f.nx, f.nz), tint: tintFor(kind, sp, rnd) });
  env.plan.lightColliders.push({
    x: c.x,
    z: c.z,
    y0: y - 0.3,
    y1: y + h,
    dx: f.tx,
    dz: f.tz,
    halfLen: hA,
    halfWid: hL,
  });
  return true;
}

function planSidewalkProps(env: Env, edge: DressEdge): void {
  const { input, plan } = env;
  const cfg = input.config.clutter;
  const sp = cfg.sidewalkProps;
  const sw = input.config.sidewalkWidth[edge.cls] ?? 0;
  const path = new Path(pointsOf(edge.points));
  const n = Math.floor(path.length / sp.spacing);
  for (const side of [1, -1]) {
    for (let i = 0; i < n; i++) {
      if (plan.lights.length >= cfg.maxLightPerChunk) return;
      const p = path.at((i + 0.5) * sp.spacing);
      const rnd = mulberry32(hash32(`lp:${Math.round(p.x * 10)}:${Math.round(p.z * 10)}:${side}`));
      if (rnd() >= sp.chance) continue;
      const nx = -p.dz * side;
      const nz = p.dx * side;
      const hw = edge.width / 2;
      const f: Frame = { cx: p.x + nx * hw, cz: p.z + nz * hw, y: 0, tx: p.dx, tz: p.dz, nx, nz };
      const centre = at(f, 0, sw / 2);
      if (quiet(input.avoid ?? [], centre.x, centre.z, cfg.zoneMargin)) continue;
      const kind = PROP_KINDS[weighted(sp.weights, rnd)] ?? 'bin';
      if (!placeLight(env, f, edge, sw, kind, 0, rnd) || kind !== 'teaCart') continue;
      // Plastic chairs for the tea drinkers on both sides of the cart.
      const chairs = 2 + Math.floor(rnd() * 3);
      for (let c = 0; c < chairs && plan.lights.length < cfg.maxLightPerChunk; c++) {
        const a = (c % 2 === 0 ? 1 : -1) * (LIGHT_SIZE.teaCart[0] + 0.45 + Math.floor(c / 2) * 0.6);
        placeLight(env, f, edge, sw, 'chair', a, rnd);
      }
    }
  }
}

// ── Entry point ───────────────────────────────────────────────────────────────────────────────────

/** Plans the chunk's clutter after the rest of the dressing so it steers clear of it. Resumable. */
export function* planClutter(
  input: PlanInput,
  plan: DressingPlan,
  sidewalks: SegmentGrid<number>,
  roads: SegmentGrid<DressEdge>,
): Generator<void, void> {
  const cfg = input.config;
  const env: Env = { input, plan, sidewalks, roads, cfg };
  const base = plan.prisms.length + plan.cylinders.length + plan.blobs.length;
  const room = (): boolean =>
    plan.prisms.length + plan.cylinders.length + plan.blobs.length - base < cfg.clutter.maxMergedPerChunk;
  // Like the compound walls: without building data nothing tells a free sidewalk from a doorstep.
  for (const edge of input.footprints ? input.edges : []) {
    if (cfg.clutter.sidewalkProps.classes.includes(edge.cls)) planSidewalkProps(env, edge);
    if (cfg.clutter.powerLine.classes.includes(edge.cls)) planPowerLines(env, edge, room);
  }
  yield;
  plan.clutterFrom.prisms = plan.prisms.length;
  plan.clutterFrom.blobs = plan.blobs.length;
  plan.clutterFrom.cylinders = plan.cylinders.length;
  yield* planWalls(env, room);
  yield* planRoofs(input, plan, room);
}
