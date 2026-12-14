import {
  EdgeFlag,
  RoadClassCode,
  WalkKind,
  type NavData,
  type NavEdge,
  type NavWalk,
} from '../../src/engine/nav/NavData.ts';
import { CHUNK_SIZE } from './00-config.ts';
import type { Features, Road } from './04-normalize.ts';
import type { Ground } from './05-terrain.ts';
import { FOOT, JunctionIndex, RANK, SIDEWALK_WIDTH, findJunctions } from './06-roads.ts';
import { densify, type Rect, type XZ } from './lib/geom.ts';

/**
 * Step 10 — navigation data (handoff §8.4/§8.6): a traffic lane graph split at real junctions, and walk paths
 * (sidewalk centrelines trimmed at junctions, footways, pedestrian bazaar streets) with a crowd density weight.
 */

const SPEED_KMH: Record<string, number> = {
  trunk: 70,
  primary: 50,
  secondary: 45,
  tertiary: 40,
  residential: 30,
  unclassified: 30,
  living_street: 20,
  service: 15,
};
const TRAFFIC_SUBCLASS_EXCLUDE = new Set(['sidewalk', 'crosswalk', 'parking_aisle', 'driveway']);
const CURB = 0.15;
const OLD_CORE = 600;

const key = (p: XZ): string => `${Math.round(p[0] * 2)}_${Math.round(p[1] * 2)}`;

function inside(bounds: Rect, p: XZ): boolean {
  return p[0] >= bounds.minX && p[0] <= bounds.maxX && p[1] >= bounds.minZ && p[1] <= bounds.maxZ;
}

/** Max edge / walk length so chunk-relative int16 decimetre coordinates always fit. */
const MAX_PIECE = 120;

interface Bucket {
  points: number[];
  edges: NavEdge[];
  walks: NavWalk[];
  signals: number[];
}

/** A baked lane edge with its plan-view polyline, for the roundabout and signal passes. */
interface GraphEdge {
  readonly a: number;
  readonly b: number;
  readonly pts: readonly XZ[];
  readonly bucket: Bucket;
  readonly index: number;
}

/** Faces of the lane graph rounder than this (4πA/P²; a square block is 0.785, an octagon 0.948) are roundabouts. */
const ROUND = 0.9;
const RING_PERIMETER: readonly [number, number] = [30, 1000];
/** A signal node (OSM puts them on the approaches) belongs to the nearest junction within this distance. */
const SIGNAL_REACH = 30;

/**
 * Roundabouts have no tag left in Overture, so they are found as the round faces of the planar lane graph: each
 * half-edge is followed by the next one clockwise at its far node. Ring edges get `EdgeFlag.roundabout`; rings
 * without one-way data circulate counter-clockwise (traffic keeps right). Returns the number of rings.
 */
export function markRoundabouts(graph: readonly GraphEdge[]): number {
  const out = new Map<number, number[]>();
  const angle = (h: number): number => {
    const e = graph[h >> 1] as GraphEdge;
    const n = e.pts.length;
    const [p, q] = h & 1 ? [e.pts[n - 1], e.pts[n - 2]] : [e.pts[0], e.pts[1]];
    return Math.atan2((q as XZ)[1] - (p as XZ)[1], (q as XZ)[0] - (p as XZ)[0]);
  };
  const origin = (h: number): number => (graph[h >> 1] as GraphEdge)[h & 1 ? 'b' : 'a'];
  for (let h = 0; h < graph.length * 2; h++) {
    const list = out.get(origin(h)) ?? [];
    list.push(h);
    out.set(origin(h), list);
  }
  const slot = new Int32Array(graph.length * 2);
  for (const list of out.values()) {
    list.sort((x, y) => angle(x) - angle(y));
    list.forEach((h, i) => (slot[h] = i));
  }
  const visited = new Uint8Array(graph.length * 2);
  let rings = 0;
  for (let start = 0; start < graph.length * 2; start++) {
    if (visited[start]) continue;
    const face: number[] = [];
    let h = start;
    // ponytail: faces longer than 64 half-edges are never roundabouts, so their walk stops early.
    while (face.length < 64 && !visited[h]) {
      visited[h] = 1;
      face.push(h);
      const twin = h ^ 1;
      const list = out.get(origin(twin)) as number[];
      h = list[((slot[twin] ?? 0) - 1 + list.length) % list.length] as number;
    }
    if (h !== start) continue;
    let area = 0;
    let perimeter = 0;
    for (const f of face) {
      const e = graph[f >> 1] as GraphEdge;
      const pts = f & 1 ? [...e.pts].reverse() : e.pts;
      for (let i = 1; i < pts.length; i++) {
        const p = pts[i - 1] as XZ;
        const q = pts[i] as XZ;
        area += p[0] * q[1] - q[0] * p[1];
        perimeter += Math.hypot(q[0] - p[0], q[1] - p[1]);
      }
    }
    area /= 2;
    if (perimeter < RING_PERIMETER[0] || perimeter > RING_PERIMETER[1]) continue;
    if ((4 * Math.PI * Math.abs(area)) / (perimeter * perimeter) < ROUND) continue;
    rings++;
    // +Z is south, so a negative area in (x, z) is counter-clockwise on the map.
    const ccw = area < 0;
    for (const f of face) {
      const e = graph[f >> 1] as GraphEdge;
      const old = e.bucket.edges[e.index] as NavEdge;
      let flags = (old.flags ?? 0) | EdgeFlag.roundabout;
      if (!(flags & (EdgeFlag.forwardOnly | EdgeFlag.backwardOnly)))
        flags |= ccw === !(f & 1) ? EdgeFlag.forwardOnly : EdgeFlag.backwardOnly;
      e.bucket.edges[e.index] = { ...old, flags };
    }
  }
  return rings;
}

export function buildNav(
  features: Features,
  ground: Ground,
  bounds: Rect,
  keep: (cx: number, cz: number) => boolean,
  log: (m: string) => void,
): Map<string, NavData> {
  const buckets = new Map<string, Bucket>();
  const bucketAt = (x: number, z: number): Bucket | null => {
    const cx = Math.floor(x / CHUNK_SIZE);
    const cz = Math.floor(z / CHUNK_SIZE);
    if (!keep(cx, cz)) return null;
    const k = `${cx}_${cz}`;
    let b = buckets.get(k);
    if (!b) {
      b = { points: [], edges: [], walks: [], signals: [] };
      buckets.set(k, b);
    }
    return b;
  };
  let edgeCount = 0;
  let walkCount = 0;
  let synthetic = 0;

  // ── Lane graph ────────────────────────────────────────────────────────────────────────────────
  const traffic = features.roads.filter(
    (r) => SPEED_KMH[r.cls] !== undefined && !r.tunnel && !(r.subclass && TRAFFIC_SUBCLASS_EXCLUDE.has(r.subclass)),
  );
  const endpointKeys = new Set<string>();
  for (const r of traffic) {
    const a = r.points[0];
    const b = r.points[r.points.length - 1];
    if (a) endpointKeys.add(key(a));
    if (b) endpointKeys.add(key(b));
  }
  const nodeIndex = new Map<string, number>();
  const nodePos = new Map<number, XZ>();
  const graph: GraphEdge[] = [];
  let nextNode = 0;
  const nodeFor = (p: XZ): number => {
    const k = key(p);
    let i = nodeIndex.get(k);
    if (i === undefined) {
      i = nextNode++;
      nodeIndex.set(k, i);
      nodePos.set(i, p);
    }
    return i;
  };
  /** Splits a densified polyline into pieces of ≤ MAX_PIECE metres (sharing their end points). */
  const pieces = (dense: readonly XZ[]): XZ[][] => {
    const out: XZ[][] = [];
    let cur: XZ[] = [dense[0] as XZ];
    let len = 0;
    for (let i = 1; i < dense.length; i++) {
      const a = dense[i - 1] as XZ;
      const b = dense[i] as XZ;
      len += Math.hypot(b[0] - a[0], b[1] - a[1]);
      cur.push(b);
      if (len >= MAX_PIECE && i < dense.length - 1) {
        out.push(cur);
        cur = [b];
        len = 0;
      }
    }
    out.push(cur);
    return out;
  };
  const addEdge = (road: Road, pts: readonly XZ[]): void => {
    if (pts.length < 2) return;
    const first = pts[0] as XZ;
    const last = pts[pts.length - 1] as XZ;
    if (!inside(bounds, first) && !inside(bounds, last)) return;
    const lift = 0.1 + (RANK[road.cls] ?? 0) * 0.008;
    const totalLanes = Math.max(2, Math.round(road.width / 3.3));
    const parts = pieces(densify(pts, 8));
    let from = nodeFor(first);
    parts.forEach((part, pi) => {
      const to = pi === parts.length - 1 ? nodeFor(last) : nodeIndex.size + 1_000_000 + synthetic++;
      const mid = part[Math.floor(part.length / 2)] as XZ;
      const bucket = bucketAt(mid[0], mid[1]);
      if (bucket) {
        const start = bucket.points.length / 3;
        for (const [x, z] of part) bucket.points.push(x, ground.height(x, z) + lift, z);
        graph.push({ a: from, b: to, pts: part, bucket, index: bucket.edges.length });
        bucket.edges.push({
          a: from,
          b: to,
          pointStart: start,
          pointCount: part.length,
          cls: RoadClassCode[road.cls as keyof typeof RoadClassCode] ?? RoadClassCode.residential,
          lanes: Math.max(1, Math.floor(totalLanes / 2)),
          width: road.width,
          speedKmh: SPEED_KMH[road.cls] ?? 30,
          flags: road.oneway === 1 ? EdgeFlag.forwardOnly : road.oneway === -1 ? EdgeFlag.backwardOnly : 0,
        });
        edgeCount++;
      }
      from = to;
    });
  };
  for (const road of traffic) {
    // Split at interior vertices where another road starts or ends (T-junctions on Overture connectors).
    let run: XZ[] = [];
    road.points.forEach((p, i) => {
      run.push(p);
      if (i > 0 && i < road.points.length - 1 && endpointKeys.has(key(p))) {
        addEdge(road, run);
        run = [p];
      }
    });
    addEdge(road, run);
  }

  const roundabouts = markRoundabouts(graph);
  const oneway = graph.filter(
    (e) => ((e.bucket.edges[e.index]?.flags ?? 0) & (EdgeFlag.forwardOnly | EdgeFlag.backwardOnly)) !== 0,
  ).length;

  // ── Signals: each traffic_signals node snaps to the nearest junction (3+ edges) within reach ────────────────
  const degree = new Map<number, number>();
  for (const e of graph) for (const n of [e.a, e.b]) degree.set(n, (degree.get(n) ?? 0) + 1);
  const cellOf = (x: number, z: number): string => `${Math.floor(x / SIGNAL_REACH)}_${Math.floor(z / SIGNAL_REACH)}`;
  const junctionCells = new Map<string, number[]>();
  for (const [n, d] of degree) {
    const p = nodePos.get(n);
    if (d < 3 || !p) continue;
    const c = cellOf(p[0], p[1]);
    junctionCells.set(c, [...(junctionCells.get(c) ?? []), n]);
  }
  const signalised = new Set<number>();
  for (const poi of features.pois) {
    if (poi.layer !== 'infrastructure' || poi.category !== 'traffic_signals') continue;
    let best = -1;
    let bestD = SIGNAL_REACH;
    const cx = Math.floor(poi.x / SIGNAL_REACH);
    const cz = Math.floor(poi.z / SIGNAL_REACH);
    for (let i = -1; i <= 1; i++) {
      for (let j = -1; j <= 1; j++) {
        for (const n of junctionCells.get(`${cx + i}_${cz + j}`) ?? []) {
          const p = nodePos.get(n) as XZ;
          const d = Math.hypot(p[0] - poi.x, p[1] - poi.z);
          if (d < bestD) {
            bestD = d;
            best = n;
          }
        }
      }
    }
    if (best >= 0) signalised.add(best);
  }
  let signalCount = 0;
  for (const n of signalised) {
    const p = nodePos.get(n) as XZ;
    const bucket = bucketAt(p[0], p[1]);
    if (!bucket) continue;
    bucket.signals.push(n);
    signalCount++;
  }

  // ── Walk paths ────────────────────────────────────────────────────────────────────────────────
  const junctions = new JunctionIndex(findJunctions(features.roads));
  const densityAt = (x: number, z: number, base: number): number => {
    const d = Math.hypot(x, z);
    const core = d < OLD_CORE ? 1 : d < OLD_CORE * 2 ? 0.6 : 0.35;
    return Math.max(10, Math.min(255, Math.round(255 * core * base)));
  };
  const addWalk = (pts: readonly XZ[], y: (x: number, z: number) => number, kind: number, base: number): void => {
    if (pts.length < 2) return;
    let length = 0;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1] as XZ;
      const b = pts[i] as XZ;
      length += Math.hypot(b[0] - a[0], b[1] - a[1]);
    }
    if (length < 6) return;
    for (const part of pieces(pts)) {
      if (part.length < 2) continue;
      const mid = part[Math.floor(part.length / 2)] as XZ;
      if (!inside(bounds, mid)) continue;
      const bucket = bucketAt(mid[0], mid[1]);
      if (!bucket) continue;
      const start = bucket.points.length / 3;
      for (const [x, z] of part) bucket.points.push(x, y(x, z), z);
      bucket.walks.push({ pointStart: start, pointCount: part.length, density: densityAt(mid[0], mid[1], base), kind });
      walkCount++;
    }
  };

  for (const road of features.roads) {
    if (road.tunnel) continue;
    const isFoot = FOOT.has(road.cls) || road.subclass === 'sidewalk' || road.subclass === 'crosswalk';
    if (isFoot) {
      const kind = road.cls === 'pedestrian' ? WalkKind.pedestrian : WalkKind.footway;
      addWalk(densify(road.points, 6), (x, z) => ground.height(x, z) + 0.08, kind, road.cls === 'pedestrian' ? 1 : 0.7);
      continue;
    }
    const sw = road.subclass === null ? (SIDEWALK_WIDTH[road.cls] ?? 0) : 0;
    if (sw <= 0) continue;
    const pts = densify(road.points, 6);
    const hw = road.width / 2;
    const lift = 0.1 + (RANK[road.cls] ?? 0) * 0.008 + CURB;
    for (const side of [1, -1]) {
      let run: XZ[] = [];
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i] as XZ;
        const prev = pts[Math.max(0, i - 1)] as XZ;
        const next = pts[Math.min(pts.length - 1, i + 1)] as XZ;
        const dx = next[0] - prev[0];
        const dz = next[1] - prev[1];
        const len = Math.hypot(dx, dz) || 1;
        const off = side * (hw + sw / 2);
        const q: XZ = [p[0] - (dz / len) * off, p[1] + (dx / len) * off];
        if (junctions.clearance(p[0], p[1], sw + 1.5) >= 0) {
          run.push(q);
        } else {
          addWalk(run, (x, z) => ground.height(x, z) + lift, WalkKind.sidewalk, road.cls === 'residential' ? 0.6 : 1);
          run = [];
        }
      }
      addWalk(run, (x, z) => ground.height(x, z) + lift, WalkKind.sidewalk, road.cls === 'residential' ? 0.6 : 1);
    }
  }
  const out = new Map<string, NavData>();
  for (const [k, b] of buckets) {
    const [cx, cz] = k.split('_').map(Number) as [number, number];
    out.set(k, {
      originX: cx * CHUNK_SIZE,
      originZ: cz * CHUNK_SIZE,
      points: Float32Array.from(b.points),
      edges: b.edges,
      walks: b.walks,
      signals: b.signals,
    });
  }
  log(
    `10 nav: ${nodeIndex.size} junction nodes, ${edgeCount} lane edges (+${synthetic} splits), ${walkCount} walk paths in ${out.size} chunks; ${signalCount} signalised junctions, ${roundabouts} roundabouts, ${oneway} one-way edges`,
  );
  return out;
}
