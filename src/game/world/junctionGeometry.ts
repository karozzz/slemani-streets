import type { JunctionLook } from '../../content/streetSurfaces';

/**
 * Junction surfaces, zebra crosswalks and stop lines from the lane graph. Pure maths (no three.js), shared by the
 * runtime overlay (Junctions.ts) and the city pipeline (tools/city/06-roads.ts).
 *
 * Plan view conventions: x east, z south, angles are atan2(z, x) and grow counter-clockwise on the (x, z) plane.
 * For an arm leaving the node along d = (dx, dz), `n = (-dz, dx)` is its left-hand side; traffic is right-hand, so
 * vehicles arriving at the node (heading -d) keep to -n, the same convention as the traffic lanes in Game.ts.
 */

export type Vec2 = readonly [number, number];

/** Nav node ids at or above this are splits of long edges, not real junctions (tools/city/10-nav.ts). */
export const SYNTHETIC_NODE_BASE = 1_000_000;

/** Ribbon lift per nav class code: `0.1 + rank * 0.008` with the ranks of tools/city/06-roads.ts `RANK`. */
const CLASS_RANK = [8, 7, 6, 5, 4, 4, 3, 2] as const;
export function roadLift(cls: number): number {
  return 0.1 + (CLASS_RANK[cls] ?? 2) * 0.008;
}

/** Distance along an arm at which its direction is measured. */
const DIRECTION_PROBE = 5;
/** Corners with an opening angle above this (radians) are straight road borders, not corners. */
const STRAIGHT_GAP = Math.PI - 0.05;
const REFLEX_GAP = Math.PI + 0.05;
const MIN_FILLET = 0.3;
const DUPLICATE = 0.02;

export interface EdgeInput {
  readonly id: number;
  readonly a: number;
  readonly b: number;
  /** Nav road class code. */
  readonly cls: number;
  /** Full carriageway width. */
  readonly width: number;
  /** World xyz triplets from the `a` end to the `b` end. */
  readonly points: ArrayLike<number>;
}

export interface Crosswalk {
  /** Centre of the bars on the road axis. */
  readonly x: number;
  readonly z: number;
  /** Unit direction of the road (away from the junction); bars run along it. */
  readonly dirX: number;
  readonly dirZ: number;
  /** Half the painted width across the road. */
  readonly halfSpan: number;
  readonly length: number;
  /** Bar centres across the road (metres to the left of the axis, `n = (-dz, dx)`). */
  readonly bars: readonly number[];
  readonly barWidth: number;
}

export interface StopLine {
  readonly x: number;
  readonly z: number;
  readonly dirX: number;
  readonly dirZ: number;
  /** Lateral range painted, metres to the left of the axis (negative = traffic's right-hand side). */
  readonly from: number;
  readonly to: number;
  readonly width: number;
}

export interface Arm {
  readonly edge: number;
  readonly cls: number;
  readonly halfWidth: number;
  /** Unit direction leaving the node. */
  readonly dirX: number;
  readonly dirZ: number;
  /** Depth along the arm where the surface ends (the deeper of its two corners). */
  readonly mouth: number;
  readonly crosswalk: Crosswalk | null;
  readonly stopLine: StopLine | null;
}

export interface JunctionLayout {
  readonly node: number;
  readonly x: number;
  readonly z: number;
  /** Surface outline, counter-clockwise by angle around the node. */
  readonly polygon: readonly Vec2[];
  readonly arms: readonly Arm[];
  /** Lowest class code among the arms (most important road). */
  readonly topClass: number;
  readonly maxWidth: number;
}

export interface Crossing {
  readonly node: number;
  readonly x: number;
  readonly z: number;
  /** Unit direction a pedestrian crosses in (perpendicular to the road). */
  readonly dirX: number;
  readonly dirZ: number;
  readonly halfLength: number;
  readonly cls: number;
}

interface PathPoint {
  readonly x: number;
  readonly z: number;
  readonly s: number;
}

interface WorkArm {
  readonly edge: EdgeInput;
  readonly path: PathPoint[];
  readonly length: number;
  readonly angle: number;
  readonly dx: number;
  readonly dz: number;
  readonly hw: number;
  readonly room: number;
  cap: number;
  mouth: number;
}

function cross(ax: number, az: number, bx: number, bz: number): number {
  return ax * bz - az * bx;
}

function wrap(a: number): number {
  const t = Math.PI * 2;
  return ((a % t) + t) % t;
}

/** Edges that can be an arm: two distinct end nodes and at least two points. */
function usable(e: EdgeInput): boolean {
  return e.a !== e.b && e.points.length >= 6;
}

/** Node centre: the mean of the end points of the edges meeting there. */
export function nodeCentre(node: number, edges: readonly EdgeInput[]): Vec2 {
  let sx = 0;
  let sz = 0;
  let n = 0;
  for (const e of edges) {
    const count = e.points.length / 3;
    const i = e.a === node ? 0 : count - 1;
    sx += e.points[i * 3] as number;
    sz += e.points[i * 3 + 2] as number;
    n++;
  }
  return [sx / n, sz / n];
}

function outwardPath(edge: EdgeInput, node: number): PathPoint[] {
  const count = edge.points.length / 3;
  const out: PathPoint[] = [];
  let s = 0;
  for (let k = 0; k < count; k++) {
    const i = edge.a === node ? k : count - 1 - k;
    const x = edge.points[i * 3] as number;
    const z = edge.points[i * 3 + 2] as number;
    const prev = out[out.length - 1];
    if (prev) {
      const step = Math.hypot(x - prev.x, z - prev.z);
      // Repeated points would give zero-length segments (no direction) in pathAt.
      if (step < DUPLICATE) continue;
      s += step;
    }
    out.push({ x, z, s });
  }
  return out;
}

/** Position and unit direction of a path at arc length `s` (clamped to the path). */
export function pathAt(path: readonly PathPoint[], s: number): { x: number; z: number; dx: number; dz: number } {
  const last = path.length - 1;
  let i = 0;
  while (i < last - 1 && (path[i + 1] as PathPoint).s < s) i++;
  const p = path[i] as PathPoint;
  const q = path[Math.min(last, i + 1)] as PathPoint;
  const len = Math.hypot(q.x - p.x, q.z - p.z) || 1;
  const t = Math.max(0, Math.min(1, (s - p.s) / (q.s - p.s || 1)));
  return { x: p.x + (q.x - p.x) * t, z: p.z + (q.z - p.z) * t, dx: (q.x - p.x) / len, dz: (q.z - p.z) / len };
}

function buildArm(edge: EdgeInput, node: number, cx: number, cz: number, look: JunctionLook): WorkArm | null {
  const path = outwardPath(edge, node);
  if (path.length < 2) return null;
  const length = (path[path.length - 1] as PathPoint).s;
  if (length < 1) return null;
  const probe = pathAt(path, Math.min(DIRECTION_PROBE, length * 0.5));
  const dx = probe.x - cx;
  const dz = probe.z - cz;
  const len = Math.hypot(dx, dz);
  if (len < 0.1) return null;
  const other = edge.a === node ? edge.b : edge.a;
  const open = other >= SYNTHETIC_NODE_BASE;
  return {
    edge,
    path,
    length,
    angle: Math.atan2(dz, dx),
    dx: dx / len,
    dz: dz / len,
    hw: edge.width / 2,
    room: length * (open ? look.markingRoomOpen : look.markingRoomBusy),
    cap: 0,
    mouth: 0,
  };
}

function mergeArms(sorted: readonly WorkArm[], look: JunctionLook): WorkArm[] {
  const out: WorkArm[] = [];
  for (const arm of sorted) {
    const prev = out[out.length - 1];
    if (prev && arm.angle - prev.angle < look.mergeAngle) {
      if (arm.hw > prev.hw) out[out.length - 1] = arm;
    } else {
      out.push(arm);
    }
  }
  const first = out[0];
  const last = out[out.length - 1];
  if (first && last && first !== last && first.angle + Math.PI * 2 - last.angle < look.mergeAngle) {
    if (last.hw > first.hw) out.shift();
    else out.pop();
  }
  return out;
}

function pushUnique(poly: Vec2[], x: number, z: number): void {
  const prev = poly[poly.length - 1];
  if (prev && Math.hypot(prev[0] - x, prev[1] - z) < DUPLICATE) return;
  poly.push([x, z]);
}

/**
 * Corner points between arm `i` (its left border) and arm `j` (its right border), counter-clockwise after `i`.
 * Returns the points relative to the node and records how deep each arm's surface reaches.
 */
function cornerPoints(i: WorkArm, j: WorkArm, look: JunctionLook, depth: { left: number; right: number }): Vec2[] {
  const theta = wrap(j.angle - i.angle);
  // Left border of i and right border of j, relative to the node.
  const ax = -i.dz * i.hw;
  const az = i.dx * i.hw;
  const bx = j.dz * j.hw;
  const bz = -j.dx * j.hw;
  depth.left = 0;
  depth.right = 0;
  if (theta >= STRAIGHT_GAP) {
    const pts: Vec2[] = [[ax, az]];
    if (theta > REFLEX_GAP) {
      const a0 = Math.atan2(az, ax);
      const delta = wrap(Math.atan2(bz, bx) - a0);
      if (delta > 0.05 && delta < Math.PI) {
        const r0 = Math.hypot(ax, az);
        const r1 = Math.hypot(bx, bz);
        for (let k = 1; k <= look.arcSteps; k++) {
          const u = k / (look.arcSteps + 1);
          const r = r0 + (r1 - r0) * u;
          pts.push([Math.cos(a0 + delta * u) * r, Math.sin(a0 + delta * u) * r]);
        }
      }
    }
    pts.push([bx, bz]);
    return pts;
  }
  const den = cross(i.dx, i.dz, j.dx, j.dz);
  const t = Math.max(0, cross(bx - ax, bz - az, j.dx, j.dz) / den);
  const s = Math.max(0, cross(bx - ax, bz - az, i.dx, i.dz) / den);
  if (t > i.cap || s > j.cap) {
    // Borders meet too far out (narrow wedge): cut the corner across at the cap depth.
    const di = Math.min(t, i.cap);
    const dj = Math.min(s, j.cap);
    depth.left = di;
    depth.right = dj;
    return [
      [ax + i.dx * di, az + i.dz * di],
      [bx + j.dx * dj, bz + j.dz * dj],
    ];
  }
  const radius = (look.curbRadius[i.edge.cls] ?? 3) / 2 + (look.curbRadius[j.edge.cls] ?? 3) / 2;
  const half = theta / 2;
  const k = Math.min(radius / Math.tan(half), i.cap - t, j.cap - s);
  if (k < MIN_FILLET) {
    depth.left = t;
    depth.right = s;
    return [[ax + i.dx * t, az + i.dz * t]];
  }
  depth.left = t + k;
  depth.right = s + k;
  const cx = ax + i.dx * t;
  const cz = az + i.dz * t;
  const t1: Vec2 = [cx + i.dx * k, cz + i.dz * k];
  const t2: Vec2 = [cx + j.dx * k, cz + j.dz * k];
  const bl = Math.hypot(i.dx + j.dx, i.dz + j.dz) || 1;
  const centreDist = (k * Math.tan(half)) / Math.sin(half);
  const ox = cx + ((i.dx + j.dx) / bl) * centreDist;
  const oz = cz + ((i.dz + j.dz) / bl) * centreDist;
  const a1 = Math.atan2(t1[1] - oz, t1[0] - ox);
  let delta = Math.atan2(t2[1] - oz, t2[0] - ox) - a1;
  if (delta > Math.PI) delta -= Math.PI * 2;
  if (delta < -Math.PI) delta += Math.PI * 2;
  const r = k * Math.tan(half);
  const pts: Vec2[] = [t1];
  for (let q = 1; q <= look.arcSteps; q++) {
    const a = a1 + (delta * q) / (look.arcSteps + 1);
    pts.push([ox + Math.cos(a) * r, oz + Math.sin(a) * r]);
  }
  pts.push(t2);
  return pts;
}

function placeMarkings(
  arm: WorkArm,
  topClass: number,
  look: JunctionLook,
): { crosswalk: Crosswalk | null; stopLine: StopLine | null } {
  const cw = look.crosswalk;
  const none = { crosswalk: null, stopLine: null };
  if (topClass > cw.junctionMaxClass || arm.edge.cls > cw.approachMaxClass || arm.edge.width < cw.minRoadWidth) {
    return none;
  }
  const sl = look.stopLine;
  const start = arm.mouth + cw.setback;
  const end = start + cw.length;
  const lineAt = end + sl.gap + sl.width / 2;
  if (lineAt + sl.width / 2 > arm.room) return none;
  const span = arm.hw - cw.edgeMargin;
  if (span < cw.barWidth) return none;
  const pitch = cw.barWidth + cw.barGap;
  const count = Math.floor((span * 2 + cw.barGap) / pitch);
  if (count < 1) return none;
  const bars: number[] = [];
  for (let k = 0; k < count; k++) bars.push((k - (count - 1) / 2) * pitch);
  const mid = pathAt(arm.path, start + cw.length / 2);
  const line = pathAt(arm.path, lineAt);
  return {
    crosswalk: {
      x: mid.x,
      z: mid.z,
      dirX: mid.dx,
      dirZ: mid.dz,
      halfSpan: span,
      length: cw.length,
      bars,
      barWidth: cw.barWidth,
    },
    stopLine: {
      x: line.x,
      z: line.z,
      dirX: line.dx,
      dirZ: line.dz,
      from: -(arm.hw - sl.edgeMargin),
      to: -sl.centreMargin,
      width: sl.width,
    },
  };
}

/**
 * Layout of one junction: surface outline with rounded corners, and the crosswalk + stop line of every arm that
 * gets them. `edges` are all the lane-graph edges meeting at `node`. Null when fewer than `minArms` distinct arms.
 */
export function layoutJunction(node: number, edges: readonly EdgeInput[], look: JunctionLook): JunctionLayout | null {
  const ordered = edges.filter(usable).sort((p, q) => p.id - q.id);
  if (ordered.length < look.minArms) return null;
  const [cx, cz] = nodeCentre(node, ordered);
  const built: WorkArm[] = [];
  for (const e of ordered) {
    const arm = buildArm(e, node, cx, cz, look);
    if (arm) built.push(arm);
  }
  built.sort((p, q) => p.angle - q.angle || p.edge.id - q.edge.id);
  const arms = mergeArms(built, look);
  if (arms.length < look.minArms) return null;
  let maxHw = 0;
  let topClass = 7;
  let maxWidth = 0;
  for (const a of arms) {
    maxHw = Math.max(maxHw, a.hw);
    topClass = Math.min(topClass, a.edge.cls);
    maxWidth = Math.max(maxWidth, a.edge.width);
  }
  for (const a of arms) a.cap = Math.min(maxHw * look.mouthPerHalfWidth + look.mouthPad, a.length * look.edgeShare);
  const rel: Vec2[] = [];
  const depth = { left: 0, right: 0 };
  arms.forEach((arm, idx) => {
    const next = arms[(idx + 1) % arms.length] as WorkArm;
    for (const p of cornerPoints(arm, next, look, depth)) pushUnique(rel, p[0], p[1]);
    arm.mouth = Math.max(arm.mouth, depth.left);
    next.mouth = Math.max(next.mouth, depth.right);
  });
  const polygon: Vec2[] = rel.map((p) => [cx + p[0], cz + p[1]]);
  const out: Arm[] = arms.map((arm) => {
    const marks = placeMarkings(arm, topClass, look);
    return {
      edge: arm.edge.id,
      cls: arm.edge.cls,
      halfWidth: arm.hw,
      dirX: arm.dx,
      dirZ: arm.dz,
      mouth: arm.mouth,
      crosswalk: marks.crosswalk,
      stopLine: marks.stopLine,
    };
  });
  return { node, x: cx, z: cz, polygon, arms: out, topClass, maxWidth };
}

/** Crossing spots for pedestrians: the centre of each crosswalk, perpendicular to its road. */
export function crossingsOf(layout: JunctionLayout): Crossing[] {
  const out: Crossing[] = [];
  for (const arm of layout.arms) {
    const cw = arm.crosswalk;
    if (!cw) continue;
    out.push({
      node: layout.node,
      x: cw.x,
      z: cw.z,
      dirX: -cw.dirZ,
      dirZ: cw.dirX,
      halfLength: cw.halfSpan,
      cls: arm.cls,
    });
  }
  return out;
}

export function chunkKeyOf(x: number, z: number, chunkSize: number): string {
  return `${Math.floor(x / chunkSize)}_${Math.floor(z / chunkSize)}`;
}

/**
 * Groups edges by junction node and keeps the nodes with at least `minArms` edges, keyed by the chunk that owns them
 * (the chunk containing the node centre, so a node shared by several chunks is built exactly once). Nodes are in id
 * order.
 */
export function junctionNodesByOwner(
  edges: readonly EdgeInput[],
  chunkSize: number,
  minArms: number,
): Map<string, Array<{ node: number; edges: EdgeInput[] }>> {
  const byNode = new Map<number, EdgeInput[]>();
  for (const e of edges) {
    if (!usable(e)) continue;
    for (const n of [e.a, e.b]) {
      if (n >= SYNTHETIC_NODE_BASE) continue;
      const list = byNode.get(n);
      if (list) list.push(e);
      else byNode.set(n, [e]);
    }
  }
  const out = new Map<string, Array<{ node: number; edges: EdgeInput[] }>>();
  for (const node of Array.from(byNode.keys()).sort((p, q) => p - q)) {
    const list = byNode.get(node) as EdgeInput[];
    if (list.length < minArms) continue;
    const [x, z] = nodeCentre(node, list);
    const key = chunkKeyOf(x, z, chunkSize);
    const bucket = out.get(key);
    if (bucket) bucket.push({ node, edges: list });
    else out.set(key, [{ node, edges: list }]);
  }
  return out;
}

/** Triangle mesh data (world space) ready for a three.js BufferGeometry or a pipeline MeshBuilder. */
export interface MeshData {
  readonly positions: number[];
  readonly normals: number[];
  readonly colors: number[];
  /** `_road` attribute (4 per vertex) for the road material, empty for paint. */
  readonly road: number[];
  readonly indices: number[];
}

export function emptyMesh(): MeshData {
  return { positions: [], normals: [], colors: [], road: [], indices: [] };
}

/** Terrain height at (x, z), without any road lift. */
export type GroundFn = (x: number, z: number) => number;

function vertex(
  m: MeshData,
  x: number,
  y: number,
  z: number,
  color: readonly number[],
  road: readonly number[],
): number {
  m.positions.push(x, y, z);
  m.normals.push(0, 1, 0);
  m.colors.push(color[0] as number, color[1] as number, color[2] as number);
  if (road.length > 0) m.road.push(road[0] as number, road[1] as number, road[2] as number, road[3] as number);
  return m.positions.length / 3 - 1;
}

/** Adds a triangle wound so it faces up. */
function upTriangle(m: MeshData, a: number, b: number, c: number): void {
  const p = m.positions;
  const ux = (p[b * 3] as number) - (p[a * 3] as number);
  const uz = (p[b * 3 + 2] as number) - (p[a * 3 + 2] as number);
  const vx = (p[c * 3] as number) - (p[a * 3] as number);
  const vz = (p[c * 3 + 2] as number) - (p[a * 3 + 2] as number);
  if (uz * vx - ux * vz >= 0) m.indices.push(a, b, c);
  else m.indices.push(a, c, b);
}

/**
 * Asphalt fans of the layouts: lifted just over the baked ribbons, `_road` flagged near-junction (no markings). Each
 * outline edge is split to about `look.cell` and the fan is cut into concentric rings sharing their vertices, so the
 * surface follows the terrain without cracks between neighbouring fan triangles.
 */
export function surfaceMesh(layouts: readonly JunctionLayout[], ground: GroundFn, look: JunctionLook): MeshData {
  const m = emptyMesh();
  for (const l of layouts) {
    const n = l.polygon.length;
    if (n < 3) continue;
    const color = l.topClass <= look.majorMaxClass ? look.asphaltMajor : look.asphaltMinor;
    const road = [0, 0, Math.min(1, l.maxWidth / 32), 1];
    const lift = roadLift(l.topClass) + look.surfaceLift;
    const at = (x: number, z: number): number => vertex(m, x, ground(x, z) + lift, z, color, road);
    const rim: Vec2[] = [];
    let reach = 0;
    for (let k = 0; k < n; k++) {
      const p0 = l.polygon[k] as Vec2;
      const p1 = l.polygon[(k + 1) % n] as Vec2;
      const steps = Math.max(1, Math.ceil(Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) / look.cell));
      for (let q = 0; q < steps; q++) {
        const u = q / steps;
        rim.push([p0[0] + (p1[0] - p0[0]) * u, p0[1] + (p1[1] - p0[1]) * u]);
      }
      reach = Math.max(reach, Math.hypot(p0[0] - l.x, p0[1] - l.z));
    }
    const rings = Math.max(1, Math.ceil(reach / look.cell));
    const centre = at(l.x, l.z);
    let inner: number[] = [];
    for (let r = 1; r <= rings; r++) {
      const f = r / rings;
      const ring = rim.map((p) => at(l.x + (p[0] - l.x) * f, l.z + (p[1] - l.z) * f));
      for (let k = 0; k < ring.length; k++) {
        const k1 = (k + 1) % ring.length;
        if (r === 1) {
          upTriangle(m, centre, ring[k] as number, ring[k1] as number);
        } else {
          upTriangle(m, inner[k] as number, ring[k] as number, ring[k1] as number);
          upTriangle(m, inner[k] as number, ring[k1] as number, inner[k1] as number);
        }
      }
      inner = ring;
    }
  }
  return m;
}

/** Paint quads (crosswalk bars and stop lines) draped on the terrain. */
export function markingsMesh(layouts: readonly JunctionLayout[], ground: GroundFn, look: JunctionLook): MeshData {
  const m = emptyMesh();
  for (const l of layouts) {
    for (const arm of l.arms) {
      const lift = roadLift(arm.cls) + look.markLift;
      const quad = (
        cx: number,
        cz: number,
        dx: number,
        dz: number,
        u0: number,
        u1: number,
        s0: number,
        s1: number,
      ): void => {
        // Lateral axis n = (-dz, dx); `s` runs along (dx, dz).
        const corner = (u: number, s: number): number => {
          const x = cx - dz * u + dx * s;
          const z = cz + dx * u + dz * s;
          return vertex(m, x, ground(x, z) + lift, z, look.paint, []);
        };
        const a = corner(u0, s0);
        const b = corner(u1, s0);
        const c = corner(u1, s1);
        const d = corner(u0, s1);
        upTriangle(m, a, b, c);
        upTriangle(m, a, c, d);
      };
      const cw = arm.crosswalk;
      if (cw) {
        for (const u of cw.bars) {
          quad(cw.x, cw.z, cw.dirX, cw.dirZ, u - cw.barWidth / 2, u + cw.barWidth / 2, -cw.length / 2, cw.length / 2);
        }
      }
      const sl = arm.stopLine;
      if (sl) {
        const pieces = Math.max(1, Math.ceil((sl.to - sl.from) / look.stopLine.segment));
        for (let k = 0; k < pieces; k++) {
          const u0 = sl.from + ((sl.to - sl.from) * k) / pieces;
          const u1 = sl.from + ((sl.to - sl.from) * (k + 1)) / pieces;
          quad(sl.x, sl.z, sl.dirX, sl.dirZ, u0, u1, -sl.width / 2, sl.width / 2);
        }
      }
    }
  }
  return m;
}
