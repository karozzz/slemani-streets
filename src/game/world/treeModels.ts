import { BufferGeometry } from 'three/webgpu';
import { encodeFacade, FacadeStyleId } from '../../content/facades';
import type { TreeSpecies } from '../../content/trees';
import { propsGeometry } from '../../engine/streaming/ChunkManager';
import type { PropSource } from '../../engine/streaming/mergeProps';

/**
 * Procedural low-poly street and park tree species (unit scale, origin at the trunk base, +Y up). Pure data, shared by the
 * streamed prop library (City) and the median dressing. Palms get real frond silhouettes (thin double-sided pinnate
 * strips and pleated fans) instead of a green ball; broadleaf crowns are loose clusters of jittered clumps with sky
 * between them. `sway` is the wind weight per vertex (0 trunk … 1 leaf tip); `card` marks thin double-sided leaves
 * that must not be displaced along their normal (the crown lumps would split the two sides apart).
 */
export interface TreeMesh {
  readonly position: Float32Array;
  readonly normal: Float32Array;
  readonly color: Float32Array;
  readonly sway: Float32Array;
  readonly card: Uint8Array;
  readonly index: Uint32Array;
}

type V3 = [number, number, number];
type Rgb = readonly [number, number, number];

class Builder {
  readonly p: number[] = [];
  readonly n: number[] = [];
  readonly c: number[] = [];
  readonly w: number[] = [];
  readonly k: number[] = [];
  readonly i: number[] = [];

  vert(p: V3, n: V3, c: Rgb, sway: number, card = 0): number {
    const len = Math.hypot(n[0], n[1], n[2]) || 1;
    this.p.push(p[0], p[1], p[2]);
    this.n.push(n[0] / len, n[1] / len, n[2] / len);
    this.c.push(c[0], c[1], c[2]);
    this.w.push(Math.min(1, Math.max(0, sway)));
    this.k.push(card);
    return this.w.length - 1;
  }

  tri(a: number, b: number, c: number): void {
    this.i.push(a, b, c);
  }

  /**
   * Two-sided leaf card from a strip of point pairs (`rows[i]` = [rib, edge]) or, with `centre`, a fan around it.
   * Front faces up (lit top), the back is a darker copy with flipped normals; vertices are shared along the card.
   */
  card(rows: ReadonlyArray<readonly [V3, V3]>, col: Rgb, sway: readonly number[], centre?: V3): void {
    const first = rows[0];
    const last = rows[rows.length - 1];
    if (!first || !last) return;
    const tipEdge = sub(last[1], first[0]);
    let nrm = cross(sub(last[0], first[0]), sub(first[1], first[0]));
    if (centre) nrm = cross(sub(first[1], centre), sub(last[1], centre));
    if (Math.hypot(...nrm) < 1e-9) nrm = cross(tipEdge, [0, 1, 0]);
    const flip = nrm[1] < 0 ? -1 : 1;
    const front: V3 = [nrm[0] * flip, nrm[1] * flip, nrm[2] * flip];
    const backCol: Rgb = [col[0] * 0.8, col[1] * 0.8, col[2] * 0.8];
    for (const side of [1, -1]) {
      const n: V3 = [front[0] * side, front[1] * side, front[2] * side];
      const c = side > 0 ? col : backCol;
      // Winding so the triangle faces `n`: (a, b, c) faces the cross of its edges, swap when that disagrees.
      const emit = (i0: number, i1: number, i2: number): void => {
        const p0 = this.p.slice(i0 * 3, i0 * 3 + 3) as V3;
        const g = cross(
          sub(this.p.slice(i1 * 3, i1 * 3 + 3) as V3, p0),
          sub(this.p.slice(i2 * 3, i2 * 3 + 3) as V3, p0),
        );
        if (g[0] * n[0] + g[1] * n[1] + g[2] * n[2] >= 0) this.tri(i0, i1, i2);
        else this.tri(i0, i2, i1);
      };
      if (centre) {
        const ci = this.vert(centre, n, c, sway[0] ?? 0, 1);
        const rim = rows.map(([, e], i) => this.vert(e, n, c, sway[i + 1] ?? 1, 1));
        for (let i = 0; i + 1 < rim.length; i++) emit(ci, rim[i] ?? ci, rim[i + 1] ?? ci);
      } else {
        const ids = rows.map(
          ([r, e], i) => [this.vert(r, n, c, sway[i] ?? 1, 1), this.vert(e, n, c, sway[i] ?? 1, 1)] as const,
        );
        for (let i = 0; i + 1 < ids.length; i++) {
          const [r0, e0] = ids[i] ?? [0, 0];
          const [r1, e1] = ids[i + 1] ?? [0, 0];
          emit(r0, r1, e1);
          emit(r0, e1, e0);
        }
      }
    }
  }

  build(): TreeMesh {
    return {
      position: Float32Array.from(this.p),
      normal: Float32Array.from(this.n),
      color: Float32Array.from(this.c),
      sway: Float32Array.from(this.w),
      card: Uint8Array.from(this.k),
      index: Uint32Array.from(this.i),
    };
  }
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** Deterministic [0, 1) stream (one per species, so the meshes never change between loads). */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Open tube through `path` (ring centres) with radii `radii`; `bulge` widens every other ring (palm leaf bases). */
function trunk(b: Builder, path: V3[], radii: number[], sides: number, col: Rgb, bulge = 0, sway = 0): void {
  const rings: number[] = [];
  path.forEach((c, r) => {
    const t = r / (path.length - 1);
    const rad = (radii[r] ?? 0.1) * (1 + (r % 2) * bulge);
    const shade = 1 - (r % 2) * bulge * 1.5;
    rings.push(b.w.length);
    for (let s = 0; s < sides; s++) {
      const a = (s / sides) * Math.PI * 2;
      const nx = Math.cos(a);
      const nz = Math.sin(a);
      b.vert(
        [c[0] + nx * rad, c[1], c[2] + nz * rad],
        [nx, 0, nz],
        [col[0] * shade, col[1] * shade, col[2] * shade],
        sway * t * t,
      );
    }
  });
  for (let r = 0; r + 1 < rings.length; r++) {
    const a0 = rings[r] ?? 0;
    const b0 = rings[r + 1] ?? 0;
    for (let s = 0; s < sides; s++) {
      const s1 = (s + 1) % sides;
      b.tri(a0 + s, b0 + s, b0 + s1);
      b.tri(a0 + s, b0 + s1, a0 + s1);
    }
  }
}

/**
 * Jittered lat-long ellipsoid (a foliage clump), smooth normals from the centre. `taper` narrows it towards the top
 * (cypress spindle); `jitter` roughens the outline.
 */
function clump(
  b: Builder,
  c: V3,
  r: V3,
  col: Rgb,
  sway: number,
  next: () => number,
  rows = 4,
  cols = 6,
  taper = 0,
  jitter = 0.25,
): void {
  const top = b.vert([c[0], c[1] + r[1], c[2]], [0, 1, 0], col, sway);
  const ring: number[] = [];
  for (let i = 1; i < rows; i++) {
    const phi = (i / rows) * Math.PI;
    const t = (1 - Math.cos(phi)) / 2;
    const narrow = 1 - taper * (1 - t);
    for (let j = 0; j < cols; j++) {
      const th = ((j + (i % 2) * 0.5) / cols) * Math.PI * 2;
      const k = 1 + (next() - 0.5) * 2 * jitter;
      const dx = Math.sin(phi) * Math.cos(th);
      const dy = Math.cos(phi);
      const dz = Math.sin(phi) * Math.sin(th);
      const shade = 0.82 + 0.18 * (dy * 0.5 + 0.5);
      ring.push(
        b.vert(
          [c[0] + dx * r[0] * k * narrow, c[1] + dy * r[1] * k, c[2] + dz * r[2] * k * narrow],
          [dx, dy, dz],
          [col[0] * shade, col[1] * shade, col[2] * shade],
          sway,
        ),
      );
    }
  }
  const bottom = b.vert([c[0], c[1] - r[1], c[2]], [0, -1, 0], col, sway);
  const at = (i: number, j: number): number => ring[i * cols + (((j % cols) + cols) % cols)] ?? top;
  for (let j = 0; j < cols; j++) b.tri(top, at(0, j + 1), at(0, j));
  for (let i = 0; i + 1 < rows - 1; i++) {
    const shift = i % 2;
    for (let j = 0; j < cols; j++) {
      b.tri(at(i, j), at(i, j + 1), at(i + 1, j + shift));
      b.tri(at(i, j + 1), at(i + 1, j + 1 + shift), at(i + 1, j + shift));
    }
  }
  for (let j = 0; j < cols; j++) b.tri(bottom, at(rows - 2, j), at(rows - 2, j + 1));
}

/**
 * Pinnate palm frond from `base`: an arched rib (rising at `pitch`, drooping by `droop`) with two leaflet halves
 * hanging off it in a V; the half width alternates per segment so the outline reads as leaflet groups.
 */
function frond(
  b: Builder,
  base: V3,
  yaw: number,
  pitch: number,
  len: number,
  width: number,
  droop: number,
  col: Rgb,
  segs = 4,
): void {
  const dx = Math.cos(yaw);
  const dz = Math.sin(yaw);
  const sx = -dz;
  const sz = dx;
  const rib: V3[] = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const h = len * t * Math.cos(pitch);
    rib.push([base[0] + dx * h, base[1] + len * t * Math.sin(pitch) - droop * len * t * t, base[2] + dz * h]);
  }
  for (const side of [1, -1]) {
    const edge = rib.map((p, i): V3 => {
      const t = i / segs;
      const w = width * Math.sin(Math.PI * Math.min(1, 0.15 + t * 0.9)) * (i % 2 === 1 ? 1 : 0.6);
      return [p[0] + sx * w * side, p[1] - w * 0.45, p[2] + sz * w * side];
    });
    b.card(
      rib.map((r, i) => [r, edge[i] ?? r] as const),
      col,
      rib.map((_, i) => i / segs),
    );
  }
}

/** Pleated fan leaf (Washingtonia) on a short stalk, facing outward along `yaw`, its plane tilted by `tilt`. */
function fanLeaf(b: Builder, top: V3, yaw: number, tilt: number, radius: number, col: Rgb): void {
  const dx = Math.cos(yaw);
  const dz = Math.sin(yaw);
  const stalk = 0.9;
  const c: V3 = [top[0] + dx * stalk, top[1] + Math.sin(tilt) * stalk * 0.6, top[2] + dz * stalk];
  // Plane axes: `s` sideways (horizontal), `e` up-and-out (tilted from vertical towards the outward direction).
  const s: V3 = [-dz, 0, dx];
  const e: V3 = [dx * Math.cos(tilt), Math.sin(tilt) + 0.35, dz * Math.cos(tilt)];
  const blades = 8;
  const rim: Array<readonly [V3, V3]> = [];
  for (let k = 0; k <= blades; k++) {
    const a = -0.15 + (k / blades) * (Math.PI + 0.3);
    const rr = radius * (k % 2 === 0 ? 1 : 0.8);
    const fold = (k % 2 === 0 ? 0.12 : -0.12) * radius;
    const p: V3 = [
      c[0] + rr * (Math.cos(a) * s[0] + Math.sin(a) * e[0]) + dx * fold,
      c[1] + rr * Math.sin(a) * e[1] - rr * 0.25 * Math.abs(Math.cos(a)),
      c[2] + rr * (Math.cos(a) * s[2] + Math.sin(a) * e[2]) + dz * fold,
    ];
    rim.push([c, p]);
  }
  b.card(rim, col, [0.3], c);
}

const BARK: Rgb = [0.36, 0.28, 0.2];

function datePalm(): TreeMesh {
  const b = new Builder();
  const next = rng(11);
  const h = 6.4;
  const path: V3[] = [];
  const radii: number[] = [];
  for (let r = 0; r <= 8; r++) {
    const t = r / 8;
    path.push([0.35 * t * t, h * t, 0.12 * t * t]);
    radii.push(0.3 - 0.07 * t);
  }
  trunk(b, path, radii, 7, [0.45, 0.36, 0.26], 0.12);
  const top: V3 = [0.35, h, 0.12];
  clump(b, [top[0], top[1] + 0.15, top[2]], [0.42, 0.5, 0.42], [0.4, 0.37, 0.22], 0.1, next, 3, 6);
  // Three tiers: young fronds up, mature ones arching out, old ones hanging low and yellower.
  const tiers: Array<[number, number, number, number, Rgb]> = [
    [4, 1.05, 2.9, 0.25, [0.34, 0.47, 0.27]],
    [5, 0.45, 3.5, 0.7, [0.36, 0.48, 0.27]],
    [3, -0.25, 3.1, 0.55, [0.42, 0.51, 0.26]],
  ];
  let yaw0 = 0;
  for (const [count, pitch, len, droop, col] of tiers) {
    for (let f = 0; f < count; f++) {
      const yaw = yaw0 + (f / count) * Math.PI * 2 + (next() - 0.5) * 0.4;
      frond(b, [top[0], top[1] + 0.25, top[2]], yaw, pitch + (next() - 0.5) * 0.2, len, 0.55, droop, col);
    }
    yaw0 += 0.6;
  }
  return b.build();
}

function fanPalm(): TreeMesh {
  const b = new Builder();
  const next = rng(23);
  const h = 8.6;
  const path: V3[] = [];
  const radii: number[] = [];
  for (let r = 0; r <= 4; r++) {
    path.push([0, (h * r) / 4, 0]);
    radii.push(0.27 - 0.08 * (r / 4) + (r === 0 ? 0.06 : 0));
  }
  trunk(b, path, radii, 6, [0.5, 0.43, 0.34]);
  // Skirt of dead, hanging leaves under the crown.
  trunk(
    b,
    [
      [0, h - 2.6, 0],
      [0, h - 0.3, 0],
    ],
    [0.3, 0.46],
    7,
    [0.5, 0.41, 0.27],
  );
  const top: V3 = [0, h, 0];
  clump(b, [0, h + 0.2, 0], [0.4, 0.45, 0.4], [0.3, 0.42, 0.2], 0.1, next, 3, 6);
  for (let k = 0; k < 11; k++) {
    const tilt = k < 4 ? 0.9 : k < 8 ? 0.35 : -0.25;
    fanLeaf(b, top, (k * 2.4) % (Math.PI * 2), tilt + (next() - 0.5) * 0.2, 1.3, [0.27, 0.43, 0.2]);
  }
  return b.build();
}

/** Broadleaf crown: clumps scattered over an ellipsoid shell (gaps between them break the silhouette). */
function broadleaf(
  seed: number,
  trunkH: number,
  crownC: number,
  spread: V3,
  clumps: number,
  size: number,
  col: Rgb,
  bark: Rgb,
  lean: number,
): TreeMesh {
  const b = new Builder();
  const next = rng(seed);
  const top: V3 = [lean, trunkH, lean * 0.4];
  trunk(b, [[0, 0, 0], [lean * 0.5, trunkH * 0.5, 0.1 * lean], top], [0.22, 0.17, 0.12], 6, bark);
  for (let k = 0; k < clumps; k++) {
    const a = (k / clumps) * Math.PI * 2 + next() * 0.8;
    const ring = k === 0 ? 0 : 0.55 + next() * 0.45;
    const c: V3 = [
      top[0] + Math.cos(a) * spread[0] * ring,
      crownC + (k === 0 ? spread[1] * 0.35 : (next() - 0.4) * spread[1]),
      top[2] + Math.sin(a) * spread[2] * ring,
    ];
    // A branch from the trunk top to each outer clump, so the clumps don't float.
    if (k > 0 && k % 2 === 1)
      trunk(
        b,
        [top, [c[0] * 0.8 + top[0] * 0.2, c[1] - size * 0.5, c[2] * 0.8 + top[2] * 0.2]],
        [0.08, 0.05],
        4,
        bark,
        0,
        0.4,
      );
    const sz = size * (0.75 + next() * 0.5);
    clump(b, c, [sz, sz * 0.8, sz], col, 0.5 + 0.5 * ring, next);
  }
  return b.build();
}

function cypress(): TreeMesh {
  const b = new Builder();
  const next = rng(41);
  trunk(
    b,
    [
      [0, 0, 0],
      [0, 1, 0],
    ],
    [0.13, 0.11],
    5,
    BARK,
  );
  clump(b, [0, 4.4, 0], [0.85, 3.8, 0.85], [0.17, 0.3, 0.14], 0.35, next, 8, 7, 0.75, 0.12);
  return b.build();
}

function aleppoPine(): TreeMesh {
  const b = new Builder();
  const next = rng(53);
  const top: V3 = [0.9, 6, 0.3];
  trunk(b, [[0, 0, 0], [0.3, 3, 0.1], top], [0.24, 0.18, 0.12], 6, [0.4, 0.3, 0.22]);
  // Flat cloud pads at the top, typical of old pines in Kurdistan parks.
  const pads: V3[] = [
    [0.9, 6.6, 0.3],
    [-0.6, 6.0, 0.9],
    [2.0, 5.6, -0.7],
    [0.2, 5.2, -1.4],
    [1.6, 6.9, 1.2],
  ];
  for (const p of pads) {
    trunk(b, [top, [p[0], p[1] - 0.3, p[2]]], [0.08, 0.05], 4, [0.4, 0.3, 0.22], 0, 0.4);
    const sz = 1.2 + next() * 0.5;
    clump(b, p, [sz, sz * 0.42, sz], [0.24, 0.36, 0.18], 0.8, next, 3, 7);
  }
  return b.build();
}

const BUILDERS: Record<TreeSpecies, () => TreeMesh> = {
  date_palm: datePalm,
  fan_palm: fanPalm,
  // Mulberry / plane-like: short trunk, dense dark round crown.
  mulberry: () => broadleaf(61, 2.4, 3.9, [1.8, 1.2, 1.8], 7, 1.25, [0.21, 0.37, 0.14], BARK, 0.15),
  // Olive: short leaning trunk, wide low grey-green crown.
  olive: () => broadleaf(67, 1.5, 2.6, [1.7, 0.6, 1.5], 6, 1.0, [0.38, 0.47, 0.32], [0.38, 0.33, 0.27], 0.45),
  // Eucalyptus: tall pale trunk, airy blue-green crown high up.
  eucalyptus: () => broadleaf(71, 7.5, 8.6, [2.2, 1.8, 2.0], 6, 1.05, [0.29, 0.42, 0.27], [0.78, 0.74, 0.66], 0.6),
  cypress,
  aleppo_pine: aleppoPine,
};

/**
 * Far silhouette (≤ 40 triangles): a three-sided trunk to `top` and one coarse jittered crown, sized to the full
 * model's outline and coloured like its leaves. Drawn instead of the full tree beyond the tree LOD distance.
 */
function farTree(
  seed: number,
  top: V3,
  trunkR: number,
  bark: Rgb,
  crown: V3,
  crownR: V3,
  leaf: Rgb,
  cols = 6,
  taper = 0,
): TreeMesh {
  const b = new Builder();
  trunk(b, [[0, 0, 0], top], [trunkR, trunkR * 0.75], 3, bark);
  clump(b, crown, crownR, leaf, 0.6, rng(seed), 3, cols, taper, 0.3);
  return b.build();
}

const FAR_BUILDERS: Record<TreeSpecies, () => TreeMesh> = {
  date_palm: () =>
    farTree(12, [0.35, 6.4, 0.12], 0.28, [0.45, 0.36, 0.26], [0.35, 6.3, 0.12], [2.8, 0.9, 2.8], [0.36, 0.48, 0.27]),
  fan_palm: () => farTree(24, [0, 8.6, 0], 0.27, [0.5, 0.43, 0.34], [0, 8.6, 0], [1.6, 1.3, 1.6], [0.27, 0.43, 0.2]),
  mulberry: () => farTree(62, [0.15, 2.4, 0.06], 0.2, BARK, [0.15, 3.9, 0.06], [2.6, 1.9, 2.6], [0.21, 0.37, 0.14]),
  olive: () =>
    farTree(68, [0.45, 1.5, 0.18], 0.2, [0.38, 0.33, 0.27], [0.45, 2.6, 0.18], [2.4, 1.3, 2.2], [0.38, 0.47, 0.32]),
  eucalyptus: () =>
    farTree(72, [0.6, 7.5, 0.24], 0.2, [0.78, 0.74, 0.66], [0.6, 8.6, 0.24], [2.8, 2.4, 2.6], [0.29, 0.42, 0.27]),
  cypress: () => farTree(42, [0, 1, 0], 0.12, BARK, [0, 4.4, 0], [0.85, 3.8, 0.85], [0.17, 0.3, 0.14], 5, 0.75),
  aleppo_pine: () =>
    farTree(54, [0.9, 6, 0.3], 0.22, [0.4, 0.3, 0.22], [0.7, 6.1, 0], [2.6, 0.9, 2.4], [0.24, 0.36, 0.18]),
};

const cache = new Map<string, TreeMesh>();

/** The species' full model, or with `far` its cheap far silhouette. */
export function treeMesh(species: TreeSpecies, far = false): TreeMesh {
  const key = far ? `${species}_far` : species;
  let m = cache.get(key);
  if (!m) {
    m = (far ? FAR_BUILDERS : BUILDERS)[species]();
    cache.set(key, m);
  }
  return m;
}

/**
 * A tree as prop library data for the buildings material: `_facade` marks it a plain prop and carries the wind
 * weight in its seed (+2 on double-sided leaf cards, which skip the crown lumps).
 */
export function treePropSource(m: TreeMesh): PropSource {
  const n = m.sway.length;
  const color = new Float32Array(n * 4).fill(1);
  const facade = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    color.set([m.color[i * 3] ?? 0, m.color[i * 3 + 1] ?? 0, m.color[i * 3 + 2] ?? 0], i * 4);
    facade.set(encodeFacade(-400, FacadeStyleId.plainProp, (m.sway[i] ?? 0) + (m.card[i] ?? 0) * 2), i * 4);
  }
  return { position: m.position, normal: m.normal, color, colorSize: 4, facade, index: m.index };
}

export function treeGeometry(m: TreeMesh): BufferGeometry {
  return propsGeometry(treePropSource(m));
}
