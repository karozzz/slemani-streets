import { EdgeFlag, polylineLengths, type NavData } from './NavData';

export interface LaneEdge {
  readonly id: number;
  readonly chunk: string;
  readonly a: number;
  readonly b: number;
  /** World-space xyz triplets. */
  readonly points: Float32Array;
  readonly lengths: Float32Array;
  readonly length: number;
  readonly lanes: number;
  readonly width: number;
  readonly speed: number;
  readonly cls: number;
  /** The only direction cars may drive (1 = a→b, -1 = b→a), or 0 for two-way. */
  readonly oneway: -1 | 0 | 1;
  readonly roundabout: boolean;
}

export interface WalkPath {
  readonly id: number;
  readonly chunk: string;
  readonly points: Float32Array;
  readonly lengths: Float32Array;
  readonly length: number;
  readonly density: number;
  readonly kind: number;
}

interface WalkEnd {
  readonly walk: number;
  readonly atStart: boolean;
  readonly x: number;
  readonly z: number;
}

const END_CELL = 12;

/** Runtime navigation graph stitched from the nav data of the currently loaded chunks. */
export class NavWorld {
  readonly edges = new Map<number, LaneEdge>();
  readonly walks = new Map<number, WalkPath>();
  private readonly byChunk = new Map<string, { edges: number[]; walks: number[]; signals: number[] }>();
  /** Signalised junction nodes of the loaded chunks. */
  readonly signals = new Set<number>();
  /** Bumped on every chunk add / remove, so views of the graph (signal heads) know when to rebuild. */
  version = 0;
  private readonly adjacency = new Map<number, Set<number>>();
  private readonly ends = new Map<string, WalkEnd[]>();
  private nextId = 1;

  private walkCache: WalkPath[] | null = null;
  private edgeCache: LaneEdge[] | null = null;

  /** Loaded walk paths as an array (cached until chunks change) for random picks. */
  walkList(): readonly WalkPath[] {
    this.walkCache ??= Array.from(this.walks.values());
    return this.walkCache;
  }

  edgeList(): readonly LaneEdge[] {
    this.edgeCache ??= Array.from(this.edges.values());
    return this.edgeCache;
  }

  /** Loaded lane edges whose chunk is `key`. */
  edgesInChunk(key: string): readonly LaneEdge[] {
    const out: LaneEdge[] = [];
    for (const id of this.byChunk.get(key)?.edges ?? []) {
      const e = this.edges.get(id);
      if (e) out.push(e);
    }
    return out;
  }

  get chunkCount(): number {
    return this.byChunk.size;
  }

  hasChunk(key: string): boolean {
    return this.byChunk.has(key);
  }

  add(key: string, nav: NavData): void {
    if (this.byChunk.has(key)) return;
    this.version++;
    const record = { edges: [] as number[], walks: [] as number[], signals: nav.signals ?? [] };
    for (const n of record.signals) this.signals.add(n);
    for (const e of nav.edges) {
      const points = nav.points.slice(e.pointStart * 3, (e.pointStart + e.pointCount) * 3);
      const lengths = polylineLengths(points, 0, e.pointCount);
      const id = this.nextId++;
      this.edges.set(id, {
        id,
        chunk: key,
        a: e.a,
        b: e.b,
        points,
        lengths,
        length: lengths[e.pointCount - 1] ?? 0,
        lanes: e.lanes,
        width: e.width,
        speed: e.speedKmh / 3.6,
        cls: e.cls,
        oneway: (e.flags ?? 0) & EdgeFlag.forwardOnly ? 1 : (e.flags ?? 0) & EdgeFlag.backwardOnly ? -1 : 0,
        roundabout: ((e.flags ?? 0) & EdgeFlag.roundabout) !== 0,
      });
      record.edges.push(id);
      this.link(e.a, id);
      this.link(e.b, id);
    }
    this.addWalks(key, nav, record.walks);
    this.byChunk.set(key, record);
    this.walkCache = null;
    this.edgeCache = null;
  }

  private addWalks(key: string, nav: NavData, ids: number[]): void {
    for (const w of nav.walks) {
      const points = nav.points.slice(w.pointStart * 3, (w.pointStart + w.pointCount) * 3);
      const lengths = polylineLengths(points, 0, w.pointCount);
      const id = this.nextId++;
      this.walks.set(id, {
        id,
        chunk: key,
        points,
        lengths,
        length: lengths[w.pointCount - 1] ?? 0,
        density: w.density,
        kind: w.kind,
      });
      ids.push(id);
      this.addEnd({ walk: id, atStart: true, x: points[0] ?? 0, z: points[2] ?? 0 });
      const n = w.pointCount - 1;
      this.addEnd({ walk: id, atStart: false, x: points[n * 3] ?? 0, z: points[n * 3 + 2] ?? 0 });
    }
  }

  private removeWalks(ids: readonly number[]): void {
    for (const id of ids) {
      const w = this.walks.get(id);
      if (!w) continue;
      this.removeEnd(id, w.points[0] ?? 0, w.points[2] ?? 0);
      const n = w.lengths.length - 1;
      this.removeEnd(id, w.points[n * 3] ?? 0, w.points[n * 3 + 2] ?? 0);
      this.walks.delete(id);
    }
  }

  /** Swaps a loaded chunk's walks for those of `nav` (lanes and signals stay): the crowd is re-cut when a landmark's collider changes. */
  replaceWalks(key: string, nav: NavData): void {
    const record = this.byChunk.get(key);
    if (!record) return;
    this.removeWalks(record.walks);
    record.walks = [];
    this.addWalks(key, nav, record.walks);
    this.walkCache = null;
  }

  remove(key: string): void {
    const record = this.byChunk.get(key);
    if (!record) return;
    this.version++;
    for (const n of record.signals) this.signals.delete(n);
    for (const id of record.edges) {
      const e = this.edges.get(id);
      if (!e) continue;
      this.adjacency.get(e.a)?.delete(id);
      this.adjacency.get(e.b)?.delete(id);
      if (this.adjacency.get(e.a)?.size === 0) this.adjacency.delete(e.a);
      if (this.adjacency.get(e.b)?.size === 0) this.adjacency.delete(e.b);
      this.edges.delete(id);
    }
    this.removeWalks(record.walks);
    this.byChunk.delete(key);
    this.walkCache = null;
    this.edgeCache = null;
  }

  /** Edges meeting at a junction node (including the one you came from). */
  edgesAt(node: number): readonly number[] {
    return Array.from(this.adjacency.get(node) ?? []);
  }

  /** Closest walk-path end within `radius` of (x, z), excluding a walk id. */
  nearestWalkEnd(x: number, z: number, radius: number, exclude: number, rnd: number): WalkEnd | null {
    const found = this.walkEndsNear(x, z, radius, exclude);
    return found[Math.floor(rnd * found.length) % found.length] ?? null;
  }

  /** Every walk path end within `radius` of (x, z), except those of walk `exclude`. */
  walkEndsNear(x: number, z: number, radius: number, exclude: number): WalkEnd[] {
    const cx = Math.floor(x / END_CELL);
    const cz = Math.floor(z / END_CELL);
    const reach = Math.ceil(radius / END_CELL);
    const found: WalkEnd[] = [];
    for (let dz = -reach; dz <= reach; dz++) {
      for (let dx = -reach; dx <= reach; dx++) {
        for (const e of this.ends.get(`${cx + dx}_${cz + dz}`) ?? []) {
          if (e.walk !== exclude && Math.hypot(e.x - x, e.z - z) <= radius) found.push(e);
        }
      }
    }
    return found;
  }

  /** Nearest point on any loaded lane edge to (x, z). */
  nearestEdge(x: number, z: number): { edge: LaneEdge; s: number; distance: number } | null {
    let best: { edge: LaneEdge; s: number; distance: number } | null = null;
    for (const e of this.edges.values()) {
      for (let i = 0; i < e.lengths.length - 1; i++) {
        const ax = e.points[i * 3] ?? 0;
        const az = e.points[i * 3 + 2] ?? 0;
        const bx = e.points[i * 3 + 3] ?? 0;
        const bz = e.points[i * 3 + 5] ?? 0;
        const dx = bx - ax;
        const dz = bz - az;
        const l2 = dx * dx + dz * dz;
        const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2)) : 0;
        const d = Math.hypot(ax + dx * t - x, az + dz * t - z);
        if (!best || d < best.distance) best = { edge: e, s: (e.lengths[i] ?? 0) + Math.sqrt(l2) * t, distance: d };
      }
    }
    return best;
  }

  private link(node: number, edge: number): void {
    let set = this.adjacency.get(node);
    if (!set) {
      set = new Set();
      this.adjacency.set(node, set);
    }
    set.add(edge);
  }

  private addEnd(e: WalkEnd): void {
    const k = `${Math.floor(e.x / END_CELL)}_${Math.floor(e.z / END_CELL)}`;
    const list = this.ends.get(k) ?? [];
    list.push(e);
    this.ends.set(k, list);
  }

  private removeEnd(walk: number, x: number, z: number): void {
    const k = `${Math.floor(x / END_CELL)}_${Math.floor(z / END_CELL)}`;
    const list = this.ends.get(k);
    if (!list) return;
    const kept = list.filter((e) => e.walk !== walk);
    if (kept.length) this.ends.set(k, kept);
    else this.ends.delete(k);
  }
}
