import type { CityMap } from '../../engine/streaming/MapFormat';

/** Undirected road graph in CSR form; node coordinates are the first vertex that created the node. */
export interface RouteGraph {
  readonly nodeCount: number;
  readonly nodeX: Float32Array;
  readonly nodeZ: Float32Array;
  /** CSR: neighbours of node n are adjTo[adjStart[n] .. adjStart[n + 1]). */
  readonly adjStart: Uint32Array;
  readonly adjTo: Uint32Array;
  /** Geometric length (m) per adjacency entry. */
  readonly adjLen: Float32Array;
  /** Travel cost per adjacency entry (length × class factor). */
  readonly adjCost: Float32Array;
  /** 1 when the adjacency entry drives against a one-way street (skipped when routing a car). */
  readonly adjWrongWay: Uint8Array;
  /** Smallest class factor, for the A* heuristic. */
  readonly minFactor: number;
  /** Undirected edges: end nodes and travel cost per metre (class factor). */
  readonly edgeA: Uint32Array;
  readonly edgeB: Uint32Array;
  readonly edgeFactor: Float32Array;
  /** Per edge: the only direction cars may drive (1 = a→b, -1 = b→a), 0 for two-way. */
  readonly edgeDir: Int8Array;
  /** Connected component per node (two nodes are connected iff their components match). */
  readonly nodeComp: Int32Array;
  readonly gridCell: number;
  /** Edge grid (every cell an edge's bounding box touches): cell key → first entry, chained through edgeCellNext. */
  readonly edgeGrid: ReadonlyMap<number, number>;
  readonly edgeCellEdge: Uint32Array;
  readonly edgeCellNext: Int32Array;
}

/** Every typed array of a graph (for transferring it out of a worker). */
export function routeGraphBuffers(g: RouteGraph): ArrayBuffer[] {
  return [
    g.nodeX,
    g.nodeZ,
    g.adjStart,
    g.adjTo,
    g.adjLen,
    g.adjCost,
    g.adjWrongWay,
    g.edgeA,
    g.edgeB,
    g.edgeFactor,
    g.edgeDir,
    g.nodeComp,
    g.edgeCellEdge,
    g.edgeCellNext,
  ].map((a) => a.buffer as ArrayBuffer);
}

const EDGE_GRID_CELL = 100;

function cellKey(cx: number, cz: number): number {
  return (cx + 32768) * 65536 + (cz + 32768);
}

/**
 * Builds the graph: polyline vertices within `snapM` of each other become one node (so shared endpoints and
 * interior vertices that coincide with another road both join), consecutive vertices become edges.
 */
export function buildRouteGraph(map: CityMap, classCost: readonly number[], snapM: number): RouteGraph {
  const pts = map.points;
  const total = pts.length / 2;
  const cell = Math.max(snapM, 0.001);
  const nodeX = new Float32Array(total);
  const nodeZ = new Float32Array(total);
  const chain = new Int32Array(total).fill(-1);
  const heads = new Map<number, number>();
  const vertexNode = new Int32Array(total).fill(-1);
  let nodeCount = 0;
  const snap2 = snapM * snapM;

  const nodeFor = (x: number, z: number): number => {
    const cx = Math.floor(x / cell);
    const cz = Math.floor(z / cell);
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        let n = heads.get(cellKey(cx + dx, cz + dz)) ?? -1;
        while (n >= 0) {
          const ex = (nodeX[n] ?? 0) - x;
          const ez = (nodeZ[n] ?? 0) - z;
          if (ex * ex + ez * ez <= snap2) return n;
          n = chain[n] ?? -1;
        }
      }
    }
    const id = nodeCount++;
    nodeX[id] = x;
    nodeZ[id] = z;
    const key = cellKey(cx, cz);
    chain[id] = heads.get(key) ?? -1;
    heads.set(key, id);
    return id;
  };

  let edgeCap = 0;
  for (const r of map.roads) edgeCap += Math.max(0, r.pointCount - 1);
  const ea = new Uint32Array(edgeCap);
  const eb = new Uint32Array(edgeCap);
  const elen = new Float32Array(edgeCap);
  const ecost = new Float32Array(edgeCap);
  const edir = new Int8Array(edgeCap);
  let edges = 0;
  let minFactor = Infinity;
  for (const f of classCost) minFactor = Math.min(minFactor, f);

  for (const r of map.roads) {
    const factor = classCost[r.cls] ?? 1;
    const dir = r.oneway ?? 0;
    let prev = -1;
    for (let k = 0; k < r.pointCount; k++) {
      const v = r.pointStart + k;
      const x = pts[v * 2] ?? 0;
      const z = pts[v * 2 + 1] ?? 0;
      const n = nodeFor(x, z);
      vertexNode[v] = n;
      if (prev >= 0 && prev !== n) {
        const px = pts[(v - 1) * 2] ?? 0;
        const pz = pts[(v - 1) * 2 + 1] ?? 0;
        const len = Math.hypot(x - px, z - pz);
        ea[edges] = prev;
        eb[edges] = n;
        elen[edges] = len;
        ecost[edges] = len * factor;
        edir[edges] = dir;
        edges++;
      }
      prev = n;
    }
  }

  const adjStart = new Uint32Array(nodeCount + 1);
  for (let e = 0; e < edges; e++) {
    adjStart[(ea[e] ?? 0) + 1]!++;
    adjStart[(eb[e] ?? 0) + 1]!++;
  }
  for (let n = 0; n < nodeCount; n++) adjStart[n + 1]! += adjStart[n] ?? 0;
  const fill = adjStart.slice(0, nodeCount);
  const adjTo = new Uint32Array(edges * 2);
  const adjLen = new Float32Array(edges * 2);
  const adjCost = new Float32Array(edges * 2);
  const adjWrongWay = new Uint8Array(edges * 2);
  for (let e = 0; e < edges; e++) {
    const a = ea[e] ?? 0;
    const b = eb[e] ?? 0;
    const ia = fill[a]!++;
    adjTo[ia] = b;
    adjLen[ia] = elen[e] ?? 0;
    adjCost[ia] = ecost[e] ?? 0;
    adjWrongWay[ia] = edir[e] === -1 ? 1 : 0;
    const ib = fill[b]!++;
    adjTo[ib] = a;
    adjLen[ib] = elen[e] ?? 0;
    adjCost[ib] = ecost[e] ?? 0;
    adjWrongWay[ib] = edir[e] === 1 ? 1 : 0;
  }

  const edgeFactor = new Float32Array(edges);
  for (let e = 0; e < edges; e++) edgeFactor[e] = (elen[e] ?? 0) > 0 ? (ecost[e] ?? 0) / (elen[e] ?? 1) : 1;
  const cellRange = (e: number, out: Int32Array): void => {
    const a = ea[e] ?? 0;
    const b = eb[e] ?? 0;
    out[0] = Math.floor(Math.min(nodeX[a] ?? 0, nodeX[b] ?? 0) / EDGE_GRID_CELL);
    out[1] = Math.floor(Math.max(nodeX[a] ?? 0, nodeX[b] ?? 0) / EDGE_GRID_CELL);
    out[2] = Math.floor(Math.min(nodeZ[a] ?? 0, nodeZ[b] ?? 0) / EDGE_GRID_CELL);
    out[3] = Math.floor(Math.max(nodeZ[a] ?? 0, nodeZ[b] ?? 0) / EDGE_GRID_CELL);
  };
  const range = new Int32Array(4);
  let entries = 0;
  for (let e = 0; e < edges; e++) {
    cellRange(e, range);
    entries += ((range[1] ?? 0) - (range[0] ?? 0) + 1) * ((range[3] ?? 0) - (range[2] ?? 0) + 1);
  }
  const edgeGrid = new Map<number, number>();
  const edgeCellEdge = new Uint32Array(entries);
  const edgeCellNext = new Int32Array(entries);
  let entry = 0;
  for (let e = 0; e < edges; e++) {
    cellRange(e, range);
    for (let cz = range[2] ?? 0; cz <= (range[3] ?? 0); cz++) {
      for (let cx = range[0] ?? 0; cx <= (range[1] ?? 0); cx++) {
        const key = cellKey(cx, cz);
        edgeCellEdge[entry] = e;
        edgeCellNext[entry] = edgeGrid.get(key) ?? -1;
        edgeGrid.set(key, entry);
        entry++;
      }
    }
  }

  const nodeComp = new Int32Array(nodeCount).fill(-1);
  const stack = new Uint32Array(nodeCount);
  let comps = 0;
  for (let seed = 0; seed < nodeCount; seed++) {
    if ((nodeComp[seed] ?? 0) >= 0) continue;
    let top = 0;
    stack[top++] = seed;
    nodeComp[seed] = comps;
    while (top > 0) {
      const n = stack[--top] ?? 0;
      const end = adjStart[n + 1] ?? 0;
      for (let i = adjStart[n] ?? 0; i < end; i++) {
        const m = adjTo[i] ?? 0;
        if ((nodeComp[m] ?? 0) >= 0) continue;
        nodeComp[m] = comps;
        stack[top++] = m;
      }
    }
    comps++;
  }

  return {
    nodeCount,
    nodeX: nodeX.slice(0, nodeCount),
    nodeZ: nodeZ.slice(0, nodeCount),
    adjStart,
    adjTo,
    adjLen,
    adjCost,
    adjWrongWay,
    minFactor: Number.isFinite(minFactor) ? minFactor : 1,
    edgeA: ea.slice(0, edges),
    edgeB: eb.slice(0, edges),
    edgeFactor,
    edgeDir: edir.slice(0, edges),
    nodeComp,
    gridCell: EDGE_GRID_CELL,
    edgeGrid,
    edgeCellEdge,
    edgeCellNext,
  };
}

/** Where a point lands on the road graph: the nearest edge and the parameter t (0 at edgeA, 1 at edgeB). */
export interface EdgeHit {
  edge: number;
  t: number;
  /** Distance (m) from the point to the edge. */
  dist: number;
}

/**
 * Projects a point onto the nearest edge within `maxM` (only edges of component `comp` when it is ≥ 0); returns
 * false (and leaves `out` alone) when there is none.
 */
export function nearestEdge(g: RouteGraph, x: number, z: number, maxM: number, out: EdgeHit, comp = -1): boolean {
  const cx = Math.floor(x / g.gridCell);
  const cz = Math.floor(z / g.gridCell);
  const rings = Math.ceil(maxM / g.gridCell);
  let best = -1;
  let bestT = 0;
  let bestD = maxM * maxM;
  for (let dz = -rings; dz <= rings; dz++) {
    for (let dx = -rings; dx <= rings; dx++) {
      let i = g.edgeGrid.get(cellKey(cx + dx, cz + dz)) ?? -1;
      while (i >= 0) {
        const e = g.edgeCellEdge[i] ?? 0;
        i = g.edgeCellNext[i] ?? -1;
        const a = g.edgeA[e] ?? 0;
        if (comp >= 0 && g.nodeComp[a] !== comp) continue;
        const b = g.edgeB[e] ?? 0;
        const ax = g.nodeX[a] ?? 0;
        const az = g.nodeZ[a] ?? 0;
        const ex = (g.nodeX[b] ?? 0) - ax;
        const ez = (g.nodeZ[b] ?? 0) - az;
        const l2 = ex * ex + ez * ez;
        const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / l2));
        const px = ax + ex * t - x;
        const pz = az + ez * t - z;
        const d = px * px + pz * pz;
        if (d < bestD || (best < 0 && d <= bestD)) {
          bestD = d;
          best = e;
          bestT = t;
        }
      }
    }
  }
  if (best < 0) return false;
  out.edge = best;
  out.t = bestT;
  out.dist = Math.sqrt(bestD);
  return true;
}

export interface FoundRoute {
  /** x, z pairs: the start point, its projection on the road, the road nodes, the goal's projection, the goal. */
  readonly points: Float32Array;
  /** Total length in metres, including the two connecting legs. */
  readonly length: number;
}

class MinHeap {
  private ids = new Int32Array(1024);
  private keys = new Float64Array(1024);
  size = 0;

  clear(): void {
    this.size = 0;
  }

  /** Key of the smallest entry (only valid while size > 0). */
  peekKey(): number {
    return this.keys[0] ?? Infinity;
  }

  push(id: number, key: number): void {
    if (this.size === this.ids.length) {
      const ids = new Int32Array(this.size * 2);
      const keys = new Float64Array(this.size * 2);
      ids.set(this.ids);
      keys.set(this.keys);
      this.ids = ids;
      this.keys = keys;
    }
    let i = this.size++;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if ((this.keys[p] ?? 0) <= key) break;
      this.ids[i] = this.ids[p] ?? 0;
      this.keys[i] = this.keys[p] ?? 0;
      i = p;
    }
    this.ids[i] = id;
    this.keys[i] = key;
  }

  /** Removes the smallest entry and returns its id. */
  pop(): number {
    const top = this.ids[0] ?? -1;
    const last = --this.size;
    const id = this.ids[last] ?? 0;
    const key = this.keys[last] ?? 0;
    let i = 0;
    for (;;) {
      let c = i * 2 + 1;
      if (c >= last) break;
      if (c + 1 < last && (this.keys[c + 1] ?? 0) < (this.keys[c] ?? 0)) c++;
      if ((this.keys[c] ?? 0) >= key) break;
      this.ids[i] = this.ids[c] ?? 0;
      this.keys[i] = this.keys[c] ?? 0;
      i = c;
    }
    this.ids[i] = id;
    this.keys[i] = key;
    return top;
  }
}

interface Scratch {
  g: Float64Array;
  prev: Int32Array;
  stamp: Uint32Array;
  run: number;
  heap: MinHeap;
}

const scratchFor = new WeakMap<RouteGraph, Scratch>();

function scratchOf(graph: RouteGraph): Scratch {
  let s = scratchFor.get(graph);
  if (!s) {
    s = {
      g: new Float64Array(graph.nodeCount),
      prev: new Int32Array(graph.nodeCount),
      stamp: new Uint32Array(graph.nodeCount),
      run: 0,
      heap: new MinHeap(),
    };
    scratchFor.set(graph, s);
  }
  return s;
}

const startHit: EdgeHit = { edge: 0, t: 0, dist: 0 };
const goalHit: EdgeHit = { edge: 0, t: 0, dist: 0 };
const altHit: EdgeHit = { edge: 0, t: 0, dist: 0 };

function copyHit(from: EdgeHit, to: EdgeHit): void {
  to.edge = from.edge;
  to.t = from.t;
  to.dist = from.dist;
}

/**
 * When the nearest edges of the two points lie in different components (an isolated service road, a road over
 * another), moves the endpoint whose re-snap into the other's component adds the least distance, at most `rejoinM`.
 * False when neither can.
 */
function shareComponent(
  g: RouteGraph,
  fx: number,
  fz: number,
  tx: number,
  tz: number,
  maxM: number,
  rejoinM: number,
): boolean {
  const sc = g.nodeComp[g.edgeA[startHit.edge] ?? 0] ?? -1;
  const gc = g.nodeComp[g.edgeA[goalHit.edge] ?? 0] ?? -1;
  if (sc === gc) return true;
  let moveStart = false;
  let extra = Infinity;
  let altEdge = 0;
  let altT = 0;
  let altDist = 0;
  if (nearestEdge(g, fx, fz, Math.min(maxM, startHit.dist + rejoinM), altHit, gc)) {
    moveStart = true;
    extra = altHit.dist - startHit.dist;
    altEdge = altHit.edge;
    altT = altHit.t;
    altDist = altHit.dist;
  }
  if (
    nearestEdge(g, tx, tz, Math.min(maxM, goalHit.dist + rejoinM), altHit, sc) &&
    altHit.dist - goalHit.dist < extra
  ) {
    copyHit(altHit, goalHit);
    return true;
  }
  if (!moveStart) return false;
  startHit.edge = altEdge;
  startHit.t = altT;
  startHit.dist = altDist;
  return true;
}

/** Search limits: see `RouteSchema` in content/map.ts. */
export interface RouteSearch {
  readonly maxSnapM: number;
  readonly rejoinM: number;
  readonly heuristicWeight: number;
}

/**
 * Cheapest road route between two world points. Both points are projected onto their nearest road edge; the search
 * starts from both ends of the start edge (charged for the part of the edge it covers) and ends at either end of the
 * goal edge, so a point mid-street never backtracks to a junction behind it. Points: the start, its projection, the
 * road nodes, the goal's projection, the goal. Null when either point is farther than `maxSnapM` from a road or the
 * two edges are not connected (after trying to re-snap one point within `rejoinM` into the other's component).
 * `heuristicWeight` > 1 (weighted A*) searches less for a route at most that much costlier.
 * `oneWay` (a car) drives one-way streets only along their direction; when that finds no route (a one-way dead end
 * the snap put us on) it falls back to ignoring them rather than showing nothing.
 */
export function findRoute(
  graph: RouteGraph,
  fromX: number,
  fromZ: number,
  toX: number,
  toZ: number,
  search: RouteSearch,
  oneWay = false,
): FoundRoute | null {
  if (oneWay)
    return (
      searchRoute(graph, fromX, fromZ, toX, toZ, search, true) ??
      searchRoute(graph, fromX, fromZ, toX, toZ, search, false)
    );
  return searchRoute(graph, fromX, fromZ, toX, toZ, search, false);
}

function searchRoute(
  graph: RouteGraph,
  fromX: number,
  fromZ: number,
  toX: number,
  toZ: number,
  search: RouteSearch,
  oneWay: boolean,
): FoundRoute | null {
  const { maxSnapM, rejoinM, heuristicWeight } = search;
  if (!nearestEdge(graph, fromX, fromZ, maxSnapM, startHit)) return null;
  if (!nearestEdge(graph, toX, toZ, maxSnapM, goalHit)) return null;
  if (!shareComponent(graph, fromX, fromZ, toX, toZ, maxSnapM, rejoinM)) return null;
  const sa = graph.edgeA[startHit.edge] ?? 0;
  const sb = graph.edgeB[startHit.edge] ?? 0;
  const ga = graph.edgeA[goalHit.edge] ?? 0;
  const gb = graph.edgeB[goalHit.edge] ?? 0;
  const nx = graph.nodeX;
  const nz = graph.nodeZ;
  const st = startHit.t;
  const gt = goalHit.t;
  const sLen = Math.hypot((nx[sb] ?? 0) - (nx[sa] ?? 0), (nz[sb] ?? 0) - (nz[sa] ?? 0));
  const gLen = Math.hypot((nx[gb] ?? 0) - (nx[ga] ?? 0), (nz[gb] ?? 0) - (nz[ga] ?? 0));
  const sF = graph.edgeFactor[startHit.edge] ?? 1;
  const gF = graph.edgeFactor[goalHit.edge] ?? 1;
  const px = (nx[sa] ?? 0) + ((nx[sb] ?? 0) - (nx[sa] ?? 0)) * st;
  const pz = (nz[sa] ?? 0) + ((nz[sb] ?? 0) - (nz[sa] ?? 0)) * st;
  const qx = (nx[ga] ?? 0) + ((nx[gb] ?? 0) - (nx[ga] ?? 0)) * gt;
  const qz = (nz[ga] ?? 0) + ((nz[gb] ?? 0) - (nz[ga] ?? 0)) * gt;
  const sDir = oneWay ? (graph.edgeDir[startHit.edge] ?? 0) : 0;
  const gDir = oneWay ? (graph.edgeDir[goalHit.edge] ?? 0) : 0;
  // On a one-way goal edge the car enters only at its tail end.
  const exitA = gDir === -1 ? Infinity : gt * gLen * gF;
  const exitB = gDir === 1 ? Infinity : (1 - gt) * gLen * gF;

  // -2: straight along the shared edge; otherwise the goal-edge end the road route leaves through.
  let via = -1;
  let best = Infinity;
  if (startHit.edge === goalHit.edge && (sDir === 0 || (sDir === 1 ? gt >= st : gt <= st))) {
    best = Math.abs(st - gt) * sLen * sF;
    via = -2;
  }

  const s = scratchOf(graph);
  s.run = (s.run + 1) >>> 0 || 1;
  if (s.run === 1) s.stamp.fill(0);
  const hf = graph.minFactor * heuristicWeight;
  const h = (n: number): number => Math.hypot((nx[n] ?? 0) - qx, (nz[n] ?? 0) - qz) * hf;
  s.heap.clear();
  const seed = (n: number, g0: number): void => {
    if (s.stamp[n] === s.run && g0 >= (s.g[n] ?? Infinity)) return;
    s.stamp[n] = s.run;
    s.g[n] = g0;
    s.prev[n] = -1;
    s.heap.push(n, g0 + h(n));
  };
  if (sDir !== 1) seed(sa, st * sLen * sF);
  if (sDir !== -1) seed(sb, (1 - st) * sLen * sF);
  while (s.heap.size > 0 && s.heap.peekKey() < best) {
    const key = s.heap.peekKey();
    const n = s.heap.pop();
    const gn = s.g[n] ?? 0;
    // Stale heap entry: the node was reached more cheaply after this one was pushed (keys and costs are doubles, so
    // a current entry's key equals g + h exactly).
    if (key > gn + h(n)) continue;
    if (n === ga && gn + exitA < best) {
      best = gn + exitA;
      via = ga;
    }
    if (n === gb && gn + exitB < best) {
      best = gn + exitB;
      via = gb;
    }
    const end = graph.adjStart[n + 1] ?? 0;
    for (let i = graph.adjStart[n] ?? 0; i < end; i++) {
      if (oneWay && graph.adjWrongWay[i] === 1) continue;
      const m = graph.adjTo[i] ?? 0;
      const ng = gn + (graph.adjCost[i] ?? 0);
      if (s.stamp[m] === s.run && ng >= (s.g[m] ?? Infinity)) continue;
      s.stamp[m] = s.run;
      s.g[m] = ng;
      s.prev[m] = n;
      s.heap.push(m, ng + h(m));
    }
  }
  if (via === -1) return null;
  let count = 0;
  if (via >= 0) for (let n = via; n >= 0; n = s.prev[n] ?? -1) count++;
  const total = count + 4;
  const points = new Float32Array(total * 2);
  points[0] = fromX;
  points[1] = fromZ;
  points[2] = px;
  points[3] = pz;
  let w = count + 1;
  if (via >= 0) {
    for (let n = via; n >= 0; n = s.prev[n] ?? -1) {
      points[w * 2] = nx[n] ?? 0;
      points[w * 2 + 1] = nz[n] ?? 0;
      w--;
    }
  }
  points[(total - 2) * 2] = qx;
  points[(total - 2) * 2 + 1] = qz;
  points[(total - 1) * 2] = toX;
  points[(total - 1) * 2 + 1] = toZ;
  let length = 0;
  for (let i = 1; i < total; i++) {
    length += Math.hypot(
      (points[i * 2] ?? 0) - (points[i * 2 - 2] ?? 0),
      (points[i * 2 + 1] ?? 0) - (points[i * 2 - 1] ?? 0),
    );
  }
  return { points, length };
}
