import { RoadClassCode, type NavData } from '../nav/NavData';
import type { PropRecord } from './ChunkFormat';

/**
 * Tree role of a prop library entry (set by the game from content/trees.ts): a baked "some tree" instance that is
 * re-typed at decode, or a species with its pick weight next to a boulevard, a street and in a park.
 */
export type PropTree =
  | { readonly kind: 'generic'; readonly boulevardReach: number; readonly streetReach: number }
  | {
      readonly kind: 'species';
      readonly boulevard: number;
      readonly street: number;
      readonly park: number;
      /** Library index of the cheap far mesh drawn instead beyond the tree LOD distance. */
      readonly far?: number;
    };

export type TreeSetting = 'boulevard' | 'street' | 'park';

const BOULEVARD = new Set<number>([RoadClassCode.trunk, RoadClassCode.primary, RoadClassCode.secondary]);

/** Distance from (x, z) to segment a–b. */
function segDist(x: number, z: number, ax: number, az: number, bx: number, bz: number): number {
  const vx = bx - ax;
  const vz = bz - az;
  const l2 = vx * vx + vz * vz;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * vx + (z - az) * vz) / l2)) : 0;
  return Math.hypot(x - ax - vx * t, z - az - vz * t);
}

/** Setting of a world point from the road graphs: near a trunk/primary/secondary road, any road, or none. */
export function treeSetting(
  x: number,
  z: number,
  navs: readonly NavData[],
  boulevardReach: number,
  streetReach: number,
): TreeSetting {
  let street = false;
  for (const nav of navs)
    for (const e of nav.edges) {
      const big = BOULEVARD.has(e.cls);
      const reach = e.width / 2 + (big ? boulevardReach : streetReach);
      for (let i = e.pointStart; i + 1 < e.pointStart + e.pointCount; i++) {
        const p = nav.points;
        if (segDist(x, z, p[i * 3] ?? 0, p[i * 3 + 2] ?? 0, p[i * 3 + 3] ?? 0, p[i * 3 + 5] ?? 0) > reach) continue;
        if (big) return 'boulevard';
        street = true;
      }
    }
  return street ? 'street' : 'park';
}

/**
 * Re-types baked tree instances (library entries of kind 'generic') to a species entry, picked by weight for the
 * setting from the nearest road and hashed from the position so a tree never changes species between loads.
 * `navs` are the chunk's own road graph plus its neighbours', so a tree by a boulevard just over the chunk border is
 * still a palm; edges whose box (grown by their reach) misses every tree are dropped first. Pure; unit-tested.
 */
export function assignTreeSpecies(
  records: readonly PropRecord[],
  allNavs: readonly NavData[],
  library: ReadonlyArray<{ readonly tree?: PropTree } | null>,
  x0: number,
  z0: number,
): readonly PropRecord[] {
  const species: Array<{ type: number; w: Record<TreeSetting, number> }> = [];
  library.forEach((s, type) => {
    if (s?.tree?.kind === 'species') species.push({ type, w: s.tree });
  });
  if (species.length === 0) return records;
  const navs = navsNearTrees(records, allNavs, library, x0, z0);
  return records.map((r) => {
    const tree = library[r.type]?.tree;
    if (tree?.kind !== 'generic') return r;
    const x = x0 + r.x;
    const z = z0 + r.z;
    const setting = treeSetting(x, z, navs, tree.boulevardReach, tree.streetReach);
    const total = species.reduce((s, e) => s + e.w[setting], 0);
    if (total <= 0) return r;
    const h = Math.imul(Math.round(x * 10) ^ Math.imul(Math.round(z * 10), 0x9e3779b1), 0x85ebca6b) >>> 0;
    let u = ((h % 10007) / 10007) * total;
    for (const e of species) {
      u -= e.w[setting];
      if (u < 0) return { ...r, type: e.type };
    }
    return r;
  });
}

/** `navs` with only the edges whose bounding box, grown by half the width plus the widest reach, overlaps a tree. */
function navsNearTrees(
  records: readonly PropRecord[],
  navs: readonly NavData[],
  library: ReadonlyArray<{ readonly tree?: PropTree } | null>,
  x0: number,
  z0: number,
): NavData[] {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let reach = 0;
  for (const r of records) {
    const t = library[r.type]?.tree;
    if (t?.kind !== 'generic') continue;
    reach = Math.max(reach, t.boulevardReach, t.streetReach);
    minX = Math.min(minX, x0 + r.x);
    maxX = Math.max(maxX, x0 + r.x);
    minZ = Math.min(minZ, z0 + r.z);
    maxZ = Math.max(maxZ, z0 + r.z);
  }
  return navs.map((nav) => ({
    ...nav,
    edges: nav.edges.filter((e) => {
      const m = e.width / 2 + reach;
      let ex0 = Infinity;
      let ex1 = -Infinity;
      let ez0 = Infinity;
      let ez1 = -Infinity;
      for (let i = e.pointStart; i < e.pointStart + e.pointCount; i++) {
        ex0 = Math.min(ex0, nav.points[i * 3] ?? 0);
        ex1 = Math.max(ex1, nav.points[i * 3] ?? 0);
        ez0 = Math.min(ez0, nav.points[i * 3 + 2] ?? 0);
        ez1 = Math.max(ez1, nav.points[i * 3 + 2] ?? 0);
      }
      return ex0 - m <= maxX && ex1 + m >= minX && ez0 - m <= maxZ && ez1 + m >= minZ;
    }),
  }));
}

/** Prop records split into non-tree props, trees at full detail and the same trees as far meshes (null without any). */
export function splitTreeRecords(
  records: readonly PropRecord[],
  library: ReadonlyArray<{ readonly tree?: PropTree } | null>,
): { props: PropRecord[]; trees: PropRecord[]; treesFar: PropRecord[] | null } {
  const props: PropRecord[] = [];
  const trees: PropRecord[] = [];
  const treesFar: PropRecord[] = [];
  for (const r of records) {
    const t = library[r.type]?.tree;
    if (!t) {
      props.push(r);
      continue;
    }
    trees.push(r);
    if (t.kind === 'species' && t.far !== undefined) treesFar.push({ ...r, type: t.far });
  }
  return { props, trees, treesFar: treesFar.length > 0 ? treesFar : null };
}

/**
 * Tree LOD switch of a chunk: full-detail trees while (x, z) is within `farFrom` metres of the chunk square
 * (cx, cz) of side `size`, far meshes beyond. Pure; unit-tested.
 */
export function treesNear(cx: number, cz: number, size: number, x: number, z: number, farFrom: number): boolean {
  const dx = Math.max(cx * size - x, 0, x - (cx + 1) * size);
  const dz = Math.max(cz * size - z, 0, z - (cz + 1) * size);
  return dx * dx + dz * dz < farFrom * farFrom;
}

/** Row-major index of the `n` × `n` tree cell (side `cell` m) holding chunk-local (x, z); edges clamp in. */
export function treeCellIndex(x: number, z: number, cell: number, n: number): number {
  const c = (v: number): number => Math.min(n - 1, Math.max(0, Math.floor(v / cell)));
  return c(z) * n + c(x);
}
