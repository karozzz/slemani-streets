import type { StreetDressingConfig } from '../../content/streetDressing';
import {
  Path,
  SYNTHETIC_NODE_MIN,
  hash32,
  isContinuation,
  mulberry32,
  pointsOf,
  type DressEdge,
  type DressingPlan,
  type PlanInput,
  type Rgb,
  type Rng,
  type SegmentGrid,
} from './dressingPlacement';

/**
 * Street props that fill the sidewalks (docs/street-dressing.md): bus / minibus stops on arterials and small kiosks
 * on wide sidewalks near junctions. Pure placement + geometry plan, no three.js. Candidates are derived from the road
 * edges alone (world coordinates, not chunk ids), thinned with a local "highest priority within the spacing wins"
 * rule, so neighbouring chunks agree about spacing without sharing state. Every prop keeps `minClear` metres of the
 * sidewalk free beside it and stays out of buildings, carriageways and other dressing.
 */

/** Local frame on a street: origin on the carriageway edge, `a` along the street, `l` outward (towards buildings). */
export interface Frame {
  readonly cx: number;
  readonly cz: number;
  readonly y: number;
  readonly tx: number;
  readonly tz: number;
  readonly nx: number;
  readonly nz: number;
}

interface Candidate {
  readonly edge: DressEdge;
  readonly side: number;
  readonly s: number;
  readonly pri: number;
  /** Point on the road centreline, and the outward normal (which side of the road the candidate is on). */
  readonly x: number;
  readonly z: number;
  readonly nx: number;
  readonly nz: number;
}

export interface Env {
  readonly input: PlanInput;
  readonly plan: DressingPlan;
  readonly sidewalks: SegmentGrid<number>;
  readonly roads: SegmentGrid<DressEdge>;
  readonly cfg: StreetDressingConfig;
}

const SAMPLE_STEP = 0.5;

export function at(f: Frame, a: number, l: number): { x: number; z: number } {
  return { x: f.cx + f.tx * a + f.nx * l, z: f.cz + f.tz * a + f.nz * l };
}

function pick<T>(list: readonly T[], rnd: Rng): T {
  return list[Math.floor(rnd() * list.length) % list.length] as T;
}

export function darker(c: Rgb, k: number): Rgb {
  return [c[0] * k, c[1] * k, c[2] * k];
}

// ── Emitters ──────────────────────────────────────────────────────────────────────────────────────

/** Box centred at (a, l), `hA` half-length along the street, `hL` half-width across it, standing on y + `y`. */
export function box(
  plan: DressingPlan,
  f: Frame,
  a: number,
  l: number,
  hA: number,
  hL: number,
  y: number,
  h: number,
  top: Rgb,
  side: Rgb,
  below = 0,
): void {
  const p0 = at(f, a - hA, l);
  const p1 = at(f, a + hA, l);
  plan.prisms.push({
    x0: p0.x,
    y0: f.y + y,
    z0: p0.z,
    x1: p1.x,
    y1: f.y + y,
    z1: p1.z,
    half: hL,
    height: h,
    below,
    top,
    side,
    capStart: true,
    capEnd: true,
  });
}

/** Box along the street from a0 to a1 whose bottom rises from y0 to y1 (a gently crowned roof). */
function slope(
  plan: DressingPlan,
  f: Frame,
  a0: number,
  a1: number,
  l: number,
  hL: number,
  y0: number,
  y1: number,
  h: number,
  top: Rgb,
  side: Rgb,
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
    half: hL,
    height: h,
    below: 0,
    top,
    side,
    capStart: true,
    capEnd: true,
  });
}

/** Box running across the street from l0 to l1 at street position `a` (an awning flap), `hA` wide each way. */
function across(
  plan: DressingPlan,
  f: Frame,
  a: number,
  l0: number,
  l1: number,
  hA: number,
  y0: number,
  y1: number,
  h: number,
  top: Rgb,
  side: Rgb,
): void {
  const p0 = at(f, a, l0);
  const p1 = at(f, a, l1);
  plan.prisms.push({
    x0: p0.x,
    y0: f.y + y0,
    z0: p0.z,
    x1: p1.x,
    y1: f.y + y1,
    z1: p1.z,
    half: hA,
    height: h,
    below: 0,
    top,
    side,
    capStart: true,
    capEnd: true,
  });
}

function collider(
  plan: DressingPlan,
  f: Frame,
  a: number,
  l: number,
  halfLen: number,
  halfWid: number,
  yTop: number,
): void {
  const c = at(f, a, l);
  plan.colliders.push({
    x: c.x,
    z: c.z,
    y0: f.y - 0.3,
    y1: f.y + yTop,
    dx: f.tx,
    dz: f.tz,
    halfLen,
    halfWid,
  });
}

// ── Bus stops ─────────────────────────────────────────────────────────────────────────────────────

/** Pole with a blank blue plate and a bus pictogram (white body, dark windows and wheels) on both faces. */
function buildPole(env: Env, f: Frame, a: number, l: number): void {
  const b = env.cfg.busStop;
  const { plan } = env;
  const pole = darker(b.plateColor, 0.35);
  box(plan, f, a, l, 0.035, 0.035, 0, b.poleHeight, pole, pole, 0.3);
  const plateY = b.poleHeight - 0.62;
  const plateH = 0.55;
  const plateHalf = 0.012;
  box(plan, f, a, l, plateHalf, 0.26, plateY, plateH, b.plateColor, b.plateColor);
  for (const face of [-1, 1]) {
    const bodyA = a + face * (plateHalf + 0.005);
    box(plan, f, bodyA, l, 0.005, 0.17, plateY + 0.17, 0.22, b.pictogramBody, b.pictogramBody);
    const detailA = a + face * (plateHalf + 0.01 + 0.0035);
    box(plan, f, detailA, l, 0.0035, 0.14, plateY + 0.29, 0.07, b.pictogramDark, b.pictogramDark);
    for (const wheel of [-1, 1]) {
      box(plan, f, detailA, l + wheel * 0.1, 0.0035, 0.032, plateY + 0.13, 0.06, b.pictogramDark, b.pictogramDark);
    }
  }
  collider(plan, f, a, l, 0.05, 0.05, b.poleHeight);
}

function buildShelter(env: Env, f: Frame, rnd: Rng, poleSign: number): void {
  const b = env.cfg.busStop;
  const { plan } = env;
  const len = b.shelterLength;
  const depth = b.shelterDepth;
  const half = len / 2;
  const roof = pick(b.roofColors, rnd);
  const frame = pick(b.frameColors, rnd);
  const bench = pick(b.benchColors, rnd);
  box(plan, f, 0, depth - 0.03, half - 0.05, 0.03, 0.1, 2.1, b.panelColor, b.panelColor, 0.2);
  box(plan, f, 0, depth - 0.03, half - 0.05, 0.045, 2.05, 0.1, frame, frame);
  box(plan, f, 0, depth - 0.03, half - 0.05, 0.045, 0.1, 0.08, frame, frame);
  for (const a of [-half + 0.05, half - 0.05]) {
    for (const l of [0.06, depth - 0.06]) box(plan, f, a, l, 0.04, 0.04, 0, 2.45, frame, frame, 0.3);
  }
  const roofL = depth / 2 - 0.02;
  const roofHalf = depth / 2 + 0.12;
  const crown = 0.6;
  slope(plan, f, -half - 0.15, -crown, roofL, roofHalf, 2.36, 2.5, 0.07, roof, roof);
  slope(plan, f, -crown, crown, roofL, roofHalf, 2.5, 2.5, 0.07, roof, roof);
  slope(plan, f, crown, half + 0.15, roofL, roofHalf, 2.5, 2.36, 0.07, roof, roof);
  const benchL = depth - 0.3;
  box(plan, f, 0, benchL, 1.0, 0.2, 0.45, 0.06, bench, frame);
  for (const a of [-0.85, 0.85]) box(plan, f, a, benchL, 0.04, 0.17, 0, 0.45, frame, frame, 0.2);
  collider(plan, f, 0, depth / 2, half, depth / 2, 2.5);
  buildPole(env, f, poleSign * (half + 0.55), 0.14);
}

/** Free road-side edge of the prop: depth of the whole footprint measured from the kerb offset. */
function busFootprint(env: Env, shelter: boolean): { aMax: number; depth: number } {
  const b = env.cfg.busStop;
  if (!shelter) return { aMax: 0.4, depth: b.poleDepth };
  return { aMax: b.shelterLength / 2 + 1.0, depth: b.shelterDepth };
}

function busFits(env: Env, sidewalk: number, shelter: boolean): boolean {
  const b = env.cfg.busStop;
  const depth = shelter ? b.shelterDepth : b.poleDepth;
  return sidewalk - b.kerbOffset - depth >= b.minClear;
}

// ── Kiosks ────────────────────────────────────────────────────────────────────────────────────────

function kioskFits(env: Env, sidewalk: number): boolean {
  const k = env.cfg.kiosk;
  return sidewalk - k.backGap - k.depth - k.counterReach >= k.minClear;
}

function buildKiosk(env: Env, f: Frame, sidewalk: number, rnd: Rng): void {
  const k = env.cfg.kiosk;
  const { plan } = env;
  const w = k.width / 2;
  const lb = sidewalk - k.backGap;
  const lf = lb - k.depth;
  const lc = (lf + lb) / 2;
  const body = pick(k.bodyColors, rnd);
  const band = pick(k.roofBandColors, rnd);
  const flapColor = pick(k.roofBandColors, rnd);
  const inner = darker(body, 0.7);
  const top = k.height;
  const openTop = top - 0.3;
  const counterY = k.counterHeight - 0.03;
  const wallTop = top - 0.1;

  box(plan, f, 0, lc, w, k.depth / 2, 0, counterY, darker(body, 0.9), body, 0.3);
  for (const a of [-w + 0.03, w - 0.03])
    box(plan, f, a, lc, 0.03, k.depth / 2, counterY, wallTop - counterY, body, body);
  box(plan, f, 0, lb - 0.03, w - 0.06, 0.03, counterY, wallTop - counterY, inner, inner);
  box(plan, f, 0, lc, w + 0.08, k.depth / 2 + 0.08, wallTop, 0.1, body, body);
  box(plan, f, 0, lf - 0.05, w + 0.06, 0.035, openTop, top - openTop - 0.02, band, band);
  const slabReach = k.counterReach + 0.45;
  box(
    plan,
    f,
    0,
    lf - k.counterReach + slabReach / 2,
    w + 0.04,
    slabReach / 2,
    counterY,
    0.06,
    k.counterColor,
    k.counterColor,
  );
  across(
    plan,
    f,
    0,
    lf - 0.085,
    lf - 0.085 - k.flapLength,
    w - 0.12,
    openTop - 0.02,
    openTop - 0.1,
    0.035,
    flapColor,
    flapColor,
  );

  const goods = k.goodsMin + Math.floor(rnd() * (k.goodsMax - k.goodsMin + 1));
  const shelfY = counterY + 0.06;
  for (let i = 0; i < goods; i++) {
    const gw = 0.05 + rnd() * 0.06;
    const gh = 0.1 + rnd() * 0.18;
    const a = (rnd() * 2 - 1) * (w - 0.2);
    const l = lf - k.counterReach + 0.08 + rnd() * (k.counterReach + 0.3);
    box(plan, f, a, l, gw, gw, shelfY, gh, pick(k.goodsColors, rnd), pick(k.goodsColors, rnd));
  }
  if (rnd() < k.kettleChance) {
    const c = at(f, w * 0.55, lf + 0.3);
    plan.cylinders.push({
      x: c.x,
      y: f.y + shelfY,
      z: c.z,
      radius: 0.1,
      height: 0.28,
      sides: 8,
      color: k.kettleColor,
      band: null,
    });
  }
  collider(plan, f, 0, (lf - k.counterReach + lb) / 2, w, (lb - lf + k.counterReach) / 2, k.height);
}

// ── Candidate generation and spacing ──────────────────────────────────────────────────────────────

function nodeTrim(node: number, gap: number): number {
  return node >= SYNTHETIC_NODE_MIN ? 0 : gap;
}

function candidatesFor(kind: 'bus' | 'kiosk', edge: DressEdge, path: Path, input: PlanInput, out: Candidate[]): void {
  const cfg = input.config;
  const first = pointsOf(edge.points)[0];
  const fx = Math.round((first?.x ?? 0) * 10);
  const fz = Math.round((first?.z ?? 0) * 10);
  const len = path.length;
  const push = (side: number, s: number, pri: number): void => {
    const p = path.at(s);
    out.push({ edge, side, s, pri, x: p.x, z: p.z, nx: -p.dz * side, nz: p.dx * side });
  };
  for (const side of [1, -1]) {
    const rnd = mulberry32(hash32(`${kind}:${fx}:${fz}:${side}`));
    if (kind === 'bus') {
      const b = cfg.busStop;
      const t0 = nodeTrim(edge.a, b.junctionGap);
      const t1 = nodeTrim(edge.b, b.junctionGap);
      const range = len - t0 - t1;
      if (range < 1) continue;
      const expected = range / b.candidateSpacing;
      const n = Math.floor(expected) + (rnd() < expected - Math.floor(expected) ? 1 : 0);
      for (let i = 0; i < n; i++) push(side, t0 + rnd() * range, rnd());
    } else {
      const k = cfg.kiosk;
      for (const end of [0, 1]) {
        const node = end === 0 ? edge.a : edge.b;
        const roll = rnd();
        const dist = k.minFromJunction + rnd() * k.reach;
        const pri = rnd();
        if (node >= SYNTHETIC_NODE_MIN || roll > k.chance) continue;
        if (input.nodeInfo(node, edge.id).degree < 3) continue;
        if (dist > len - k.minFromJunction * 0.5) continue;
        push(side, end === 0 ? dist : len - dist, pri);
      }
    }
  }
}

/**
 * Random sequential selection: candidates are taken in priority order and kept unless one already kept sits on the
 * same side of the street within `minSpacing`. The priorities come from the edge geometry, so every chunk that sees
 * the same candidates makes the same choices (about 1.3 x `minSpacing` apart once candidates are dense). Returns the
 * kept candidates that belong to this chunk's edges.
 */
function winners(all: readonly Candidate[], own: ReadonlySet<number>, minSpacing: number): Candidate[] {
  const order = [...all].sort((a, b) => b.pri - a.pri || b.x - a.x || b.z - a.z);
  const kept: Candidate[] = [];
  for (const c of order) {
    let free = true;
    for (const o of kept) {
      if (c.nx * o.nx + c.nz * o.nz <= 0) continue;
      if (Math.hypot(c.x - o.x, c.z - o.z) < minSpacing) {
        free = false;
        break;
      }
    }
    if (free) kept.push(c);
  }
  return kept.filter((c) => own.has(c.edge.id));
}

// ── Site checks ───────────────────────────────────────────────────────────────────────────────────

/** Lateral samples are a grid over the footprint: a in [-aMax, aMax], l in [l0, l1], on `SAMPLE_STEP`. */
export function siteHeight(
  env: Env,
  f: Frame,
  edge: DressEdge,
  sidewalk: number,
  area: { aMin: number; aMax: number; l0: number; l1: number },
  margin: number,
  maxSlope: number,
  buildingL1: number,
): number | null {
  const { sidewalks, roads, input, plan } = env;
  let yMin = Infinity;
  let yMax = -Infinity;
  let ySum = 0;
  let n = 0;
  const aSteps = Math.max(1, Math.ceil((area.aMax - area.aMin) / SAMPLE_STEP));
  const lSteps = Math.max(1, Math.ceil((area.l1 - area.l0) / SAMPLE_STEP));
  for (let i = 0; i <= aSteps; i++) {
    for (let j = 0; j <= lSteps; j++) {
      const a = area.aMin + ((area.aMax - area.aMin) * i) / aSteps;
      const l = area.l0 + ((area.l1 - area.l0) * j) / lSteps;
      const p = at(f, a, l);
      const hit = sidewalks.nearest(p.x, p.z, sidewalk / 2 + 0.35);
      if (!hit) return null;
      const road = roads.nearest(p.x, p.z, 14, (e) => e !== edge && !isContinuation(e, edge));
      if (road && road.dist < road.data.width / 2 + 0.4) return null;
      if (l <= buildingL1 && input.footprints?.blocked(p.x, p.z)) return null;
      yMin = Math.min(yMin, hit.y);
      yMax = Math.max(yMax, hit.y);
      ySum += hit.y;
      n++;
    }
  }
  if (yMax - yMin > maxSlope) return null;
  for (let i = 0; i <= aSteps; i++) {
    for (let j = 0; j <= lSteps; j++) {
      const a = area.aMin + ((area.aMax - area.aMin) * i) / aSteps;
      const l = area.l0 + ((area.l1 - area.l0) * j) / lSteps;
      const p = at(f, a, l);
      for (const c of plan.colliders) {
        const dx = p.x - c.x;
        const dz = p.z - c.z;
        const u = dx * c.dx + dz * c.dz;
        const v = -dx * c.dz + dz * c.dx;
        if (Math.abs(u) <= c.halfLen + margin && Math.abs(v) <= c.halfWid + margin) return null;
      }
    }
  }
  return ySum / n;
}

/** Frame at the candidate with the ground height still unknown (0). */
function probeFrame(c: Candidate, path: Path): Frame {
  const p = path.at(c.s);
  const hw = c.edge.width / 2;
  return { cx: c.x + c.nx * hw, cz: c.z + c.nz * hw, y: 0, tx: p.dx, tz: p.dz, nx: c.nx, nz: c.nz };
}

// ── Entry point ───────────────────────────────────────────────────────────────────────────────────

/**
 * Plans bus stops and kiosks for the chunk's edges, after the rest of the dressing so it can steer clear of it.
 * Resumable: yields every few edges.
 */
export function* planStreetProps(
  input: PlanInput,
  plan: DressingPlan,
  sidewalks: SegmentGrid<number>,
  roads: SegmentGrid<DressEdge>,
): Generator<void, void> {
  const cfg = input.config;
  const env: Env = { input, plan, sidewalks, roads, cfg };
  const own = new Set<number>(input.edges.map((e) => e.id));
  if (own.size === 0) return;
  const paths = new Map<number, Path>();
  const pathOf = (e: DressEdge): Path => {
    let p = paths.get(e.id);
    if (!p) {
      p = new Path(pointsOf(e.points));
      paths.set(e.id, p);
    }
    return p;
  };
  const sidewalkOf = (e: DressEdge): number => cfg.sidewalkWidth[e.cls] ?? 0;
  const busCands: Candidate[] = [];
  const kioskCands: Candidate[] = [];
  let seen = 0;
  for (const e of input.nearbyEdges) {
    const sw = sidewalkOf(e);
    if (cfg.busStop.classes.includes(e.cls) && (busFits(env, sw, true) || busFits(env, sw, false))) {
      candidatesFor('bus', e, pathOf(e), input, busCands);
    }
    if (cfg.kiosk.classes.includes(e.cls) && kioskFits(env, sw)) {
      candidatesFor('kiosk', e, pathOf(e), input, kioskCands);
    }
    if (++seen % 40 === 0) yield;
  }
  yield;

  const room = (): boolean => plan.prisms.length < cfg.maxPrismsPerChunk - 120;

  for (const c of winners(busCands, own, cfg.busStop.minSpacing)) {
    if (!room()) break;
    placeBusStop(env, c, pathOf(c.edge), sidewalkOf(c.edge));
    yield;
  }
  for (const c of winners(kioskCands, own, cfg.kiosk.minSpacing)) {
    if (!room()) break;
    placeKiosk(env, c, pathOf(c.edge), sidewalkOf(c.edge));
    yield;
  }
}

function placeBusStop(env: Env, c: Candidate, path: Path, sidewalk: number): void {
  const b = env.cfg.busStop;
  const rnd = mulberry32(hash32(`busstyle:${Math.round(c.x * 10)}:${Math.round(c.z * 10)}`));
  const shelter = busFits(env, sidewalk, true);
  if (!shelter && !busFits(env, sidewalk, false)) return;
  const f = probeFrame(c, path);
  const body = busFootprint(env, shelter);
  // The shelter sits at the kerb offset; its frame origin moves out to that line.
  const kerb: Frame = { ...f, cx: f.cx + f.nx * b.kerbOffset, cz: f.cz + f.nz * b.kerbOffset };
  const poleSign = rnd() < 0.5 ? -1 : 1;
  const area = { aMin: -body.aMax, aMax: body.aMax, l0: 0, l1: body.depth };
  const y = siteHeight(env, kerb, c.edge, sidewalk, area, b.dressingClearance, b.maxSlope, body.depth);
  if (y === null) return;
  const placed: Frame = { ...kerb, y };
  if (shelter) buildShelter(env, placed, rnd, poleSign);
  else buildPole(env, placed, 0, 0.12);
  env.plan.props.push({ kind: 'busStop', x: placed.cx, y, z: placed.cz, dx: placed.tx, dz: placed.tz });
}

function placeKiosk(env: Env, c: Candidate, path: Path, sidewalk: number): void {
  const k = env.cfg.kiosk;
  const rnd = mulberry32(hash32(`kioskstyle:${Math.round(c.x * 10)}:${Math.round(c.z * 10)}`));
  const f = probeFrame(c, path);
  for (const p of env.plan.props) {
    if (p.kind === 'busStop' && Math.hypot(p.x - f.cx, p.z - f.cz) < k.busStopGap) return;
  }
  const lb = sidewalk - k.backGap;
  const lf = lb - k.depth - k.counterReach;
  const area = { aMin: -k.width / 2, aMax: k.width / 2, l0: lf, l1: lb };
  const y = siteHeight(env, f, c.edge, sidewalk, area, k.dressingClearance, k.maxSlope, lb - 0.1);
  if (y === null) return;
  const placed: Frame = { ...f, y };
  buildKiosk(env, placed, sidewalk, rnd);
  env.plan.props.push({ kind: 'kiosk', x: placed.cx, y, z: placed.cz, dx: placed.tx, dz: placed.tz });
}
