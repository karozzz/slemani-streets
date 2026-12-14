import { BufferAttribute, BufferGeometry } from 'three/webgpu';

/**
 * Tiny procedural mesh kit for crowd/traffic models. Every vertex carries:
 * `part` (colour slot 0–7, 7 = vertex colour) and `rig` = (limb id, pivotY, pivotZ) — see game/world/CrowdMaterial.
 * Coordinates: metres, Y up, models face −Z, origin on the ground between the feet / wheels.
 */
export type Vec3 = readonly [number, number, number];

export const Part = { skin: 0, hair: 1, top: 2, bottom: 3, shoes: 4, accent: 5, headwear: 6, fixed: 7 } as const;
export const Limb = { body: 0, legL: 1, legR: 2, armL: 3, armR: 4, hem: 5, tail: 6, head: 7 } as const;

/**
 * A vertex's limb code carries how strongly it follows its limb: `limb + (1 - weight) * LIMB_WEIGHT_SPAN`, so a
 * trouser seat or a skirt's waist bends into the pelvis instead of tearing. Whole numbers are full weight, and every
 * code still rounds (and compares against the `limb ± 0.5` bands) to its limb.
 */
export const LIMB_WEIGHT_SPAN = 0.4;
export const limbCode = (limb: number, weight: number): number => limb + (1 - weight) * LIMB_WEIGHT_SPAN;
export const limbWeight = (code: number): number =>
  Math.max(0, Math.min(1, 1 - (code - Math.round(code)) / LIMB_WEIGHT_SPAN));
/** Rest height of the joint each limb swings about: legs at the hip, arms at the shoulder, a skirt hem at the waist. */
export const LIMB_PIVOT_Y: Readonly<Partial<Record<number, number>>> = {
  [Limb.legL]: 0.92,
  [Limb.legR]: 0.92,
  [Limb.armL]: 1.43,
  [Limb.armR]: 1.43,
  [Limb.hem]: 0.95,
};

export interface Style {
  readonly part: number;
  readonly limb?: number;
  readonly pivot?: readonly [number, number];
  /** Fixed colour for part 7. */
  readonly color?: Vec3;
}

const BLACK: Vec3 = [0.05, 0.05, 0.05];

/** One elliptical cross-section of `MeshKit.loft`. */
export interface Ring {
  readonly y: number;
  readonly rx: number;
  readonly rz: number;
  readonly dz?: number;
}

/**
 * Loft rings (bottom to top) with extra rings linearly interpolated at each height in `at` that falls strictly
 * between two of them, so the surface keeps its shape but gains vertices there (e.g. at a knee that bends).
 */
export function splitRings(rings: readonly Ring[], at: readonly number[]): Ring[] {
  const out: Ring[] = [];
  for (let j = 0; j < rings.length; j++) {
    const r = rings[j] as Ring;
    const prev = j > 0 ? (rings[j - 1] as Ring) : null;
    if (prev) {
      for (const y of at) {
        if (y <= prev.y + 1e-4 || y >= r.y - 1e-4) continue;
        const t = (y - prev.y) / (r.y - prev.y);
        const dz = (prev.dz ?? 0) + ((r.dz ?? 0) - (prev.dz ?? 0)) * t;
        out.push({ y, rx: prev.rx + (r.rx - prev.rx) * t, rz: prev.rz + (r.rz - prev.rz) * t, ...(dz ? { dz } : {}) });
      }
    }
    out.push(r);
  }
  return out;
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

/** A prebuilt mesh with per-vertex colour slots (Part) and fixed colours, for `MeshKit.mesh`. */
export interface PartMesh {
  readonly position: Float32Array;
  readonly normal: Float32Array;
  readonly color: Float32Array;
  readonly part: Float32Array;
  readonly index: Uint32Array;
  /** Per-vertex rig (limb, pivotY, pivotZ), e.g. a Blender body; without it every vertex takes the style's. */
  readonly rig?: Float32Array;
}

export class MeshKit {
  private readonly pos: number[] = [];
  private readonly nrm: number[] = [];
  private readonly col: number[] = [];
  private readonly part: number[] = [];
  private readonly rig: number[] = [];
  private readonly idx: number[] = [];

  private vertex(p: Vec3, n: Vec3, s: Style): number {
    this.pos.push(p[0], p[1], p[2]);
    this.nrm.push(n[0], n[1], n[2]);
    const c = s.color ?? BLACK;
    this.col.push(c[0], c[1], c[2]);
    this.part.push(s.part);
    this.rig.push(s.limb ?? 0, s.pivot?.[0] ?? 0, s.pivot?.[1] ?? 0);
    return this.pos.length / 3 - 1;
  }

  /**
   * Appends a prebuilt triangle mesh (a Blender part, see blenderHeads.ts) with its own colour slots: every vertex
   * takes its part and fixed colour from the mesh, and its rig from the mesh when it has one, else from `s`.
   */
  mesh(m: PartMesh, s: Style): void {
    const base = this.pos.length / 3;
    const n = m.position.length / 3;
    for (let i = 0; i < n; i++) {
      this.pos.push(m.position[i * 3] ?? 0, m.position[i * 3 + 1] ?? 0, m.position[i * 3 + 2] ?? 0);
      this.nrm.push(m.normal[i * 3] ?? 0, m.normal[i * 3 + 1] ?? 1, m.normal[i * 3 + 2] ?? 0);
      this.col.push(m.color[i * 3] ?? 0, m.color[i * 3 + 1] ?? 0, m.color[i * 3 + 2] ?? 0);
      this.part.push(m.part[i] ?? 0);
      if (m.rig) this.rig.push(m.rig[i * 3] ?? 0, m.rig[i * 3 + 1] ?? 0, m.rig[i * 3 + 2] ?? 0);
      else this.rig.push(s.limb ?? 0, s.pivot?.[0] ?? 0, s.pivot?.[1] ?? 0);
    }
    for (const i of m.index) this.idx.push(base + i);
  }

  /** Quad with explicit corners (counter-clockwise when seen from the side the normal points to). */
  quad(a: Vec3, b: Vec3, c: Vec3, d: Vec3, n: Vec3, s: Style): void {
    const i = this.vertex(a, n, s);
    this.vertex(b, n, s);
    this.vertex(c, n, s);
    this.vertex(d, n, s);
    this.idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }

  /**
   * Box between y0 and y1 centred at (cx, cz), optionally tapered: bottom half sizes (bx, bz), top half sizes (tx, tz).
   */
  box(
    cx: number,
    cz: number,
    y0: number,
    y1: number,
    bx: number,
    bz: number,
    s: Style,
    tx = bx,
    tz = bz,
    topOffsetZ = 0,
  ): void {
    const B: Vec3[] = [
      [cx - bx, y0, cz - bz],
      [cx + bx, y0, cz - bz],
      [cx + bx, y0, cz + bz],
      [cx - bx, y0, cz + bz],
    ];
    const tzc = cz + topOffsetZ;
    const T: Vec3[] = [
      [cx - tx, y1, tzc - tz],
      [cx + tx, y1, tzc - tz],
      [cx + tx, y1, tzc + tz],
      [cx - tx, y1, tzc + tz],
    ];
    const face = (a: Vec3, b: Vec3, c: Vec3, d: Vec3): void => {
      const u: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const v: Vec3 = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
      const n: Vec3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const l = Math.hypot(n[0], n[1], n[2]) || 1;
      this.quad(a, b, c, d, [n[0] / l, n[1] / l, n[2] / l], s);
    };
    const [b0, b1, b2, b3] = B as [Vec3, Vec3, Vec3, Vec3];
    const [t0, t1, t2, t3] = T as [Vec3, Vec3, Vec3, Vec3];
    face(b0, t0, t1, b1); // −Z (front)
    face(b1, t1, t2, b2); // +X
    face(b2, t2, t3, b3); // +Z (back)
    face(b3, t3, t0, b0); // −X
    face(t0, t3, t2, t1); // top
    face(b0, b1, b2, b3); // bottom
  }

  /** Vertical frustum (cylinder when r0 = r1) with smooth sides and optional caps; elliptical via sx/sz scales. */
  frustum(
    cx: number,
    cz: number,
    y0: number,
    y1: number,
    r0: number,
    r1: number,
    sides: number,
    s: Style,
    caps = true,
    sx = 1,
    sz = 1,
  ): void {
    const slope = (r0 - r1) / Math.max(1e-4, y1 - y0);
    const nl = Math.hypot(1, slope);
    const start = this.pos.length / 3;
    for (let i = 0; i <= sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const n: Vec3 = [ca / nl, slope / nl, sa / nl];
      this.vertex([cx + ca * r0 * sx, y0, cz + sa * r0 * sz], n, s);
      this.vertex([cx + ca * r1 * sx, y1, cz + sa * r1 * sz], n, s);
    }
    for (let i = 0; i < sides; i++) {
      const a = start + i * 2;
      // Outward-facing winding.
      this.idx.push(a, a + 1, a + 3, a, a + 3, a + 2);
    }
    if (!caps) return;
    for (const [y, r, up] of [
      [y1, r1, 1],
      [y0, r0, -1],
    ] as const) {
      if (r < 1e-4) continue;
      const c = this.vertex([cx, y, cz], [0, up, 0], s);
      const ring = this.pos.length / 3;
      for (let i = 0; i < sides; i++) {
        const a = (i / sides) * Math.PI * 2;
        this.vertex([cx + Math.cos(a) * r * sx, y, cz + Math.sin(a) * r * sz], [0, up, 0], s);
      }
      for (let i = 0; i < sides; i++) {
        const j = (i + 1) % sides;
        if (up > 0) this.idx.push(c, ring + j, ring + i);
        else this.idx.push(c, ring + i, ring + j);
      }
    }
  }

  /** Ellipsoid with radii (rx, ry, rz) centred at c; `thetaMax` below pi leaves the underside open (a dome). */
  ellipsoid(c: Vec3, rx: number, ry: number, rz: number, lat: number, lon: number, s: Style, thetaMax = Math.PI): void {
    const start = this.pos.length / 3;
    for (let i = 0; i <= lat; i++) {
      const th = (i / lat) * thetaMax;
      const st = Math.sin(th);
      const ct = Math.cos(th);
      for (let j = 0; j <= lon; j++) {
        const ph = (j / lon) * Math.PI * 2;
        const x = st * Math.cos(ph);
        const z = st * Math.sin(ph);
        const y = ct;
        const n: Vec3 = [x / rx, y / ry, z / rz];
        const l = Math.hypot(n[0], n[1], n[2]) || 1;
        this.vertex([c[0] + x * rx, c[1] + y * ry, c[2] + z * rz], [n[0] / l, n[1] / l, n[2] / l], s);
      }
    }
    for (let i = 0; i < lat; i++) {
      for (let j = 0; j < lon; j++) {
        const a = start + i * (lon + 1) + j;
        const b = a + lon + 1;
        this.idx.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
  }

  /**
   * Parametric surface over a (rows + 1) x (cols + 1) grid of points from `at(i, j)`, wound like `ellipsoid`: `i`
   * runs from the top down and `j` around, anticlockwise seen from above, so the outside faces out. Normals come from
   * the neighbouring points (wrapping around the columns when `wrap`), `pole(i)` supplies the normal of a row that
   * collapses to a point, and triangles with two coincident corners are left out.
   */
  grid(
    rows: number,
    cols: number,
    at: (i: number, j: number) => Vec3,
    s: Style,
    wrap = true,
    pole: (i: number) => Vec3 = (i) => [0, i === 0 ? 1 : -1, 0],
  ): void {
    const start = this.pos.length / 3;
    const pts: Vec3[] = [];
    for (let i = 0; i <= rows; i++) for (let j = 0; j <= cols; j++) pts.push(at(i, j));
    const P = (i: number, j: number): Vec3 => {
      const jj = wrap ? ((j % cols) + cols) % cols : Math.max(0, Math.min(cols, j));
      return pts[Math.max(0, Math.min(rows, i)) * (cols + 1) + jj] as Vec3;
    };
    for (let i = 0; i <= rows; i++) {
      for (let j = 0; j <= cols; j++) {
        const c = cross(sub(P(i, j + 1), P(i, j - 1)), sub(P(i + 1, j), P(i - 1, j)));
        const l = Math.hypot(c[0], c[1], c[2]);
        this.vertex(P(i, j), l < 1e-12 ? pole(i) : [c[0] / l, c[1] / l, c[2] / l], s);
      }
    }
    const same = (a: number, b: number): boolean => {
      const p = pts[a - start] as Vec3;
      const q = pts[b - start] as Vec3;
      return Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) + Math.abs(p[2] - q[2]) < 1e-9;
    };
    const tri = (a: number, b: number, c: number): void => {
      if (!same(a, b) && !same(b, c) && !same(a, c)) this.idx.push(a, b, c);
    };
    for (let i = 0; i < rows; i++) {
      for (let j = 0; j < cols; j++) {
        const a = start + i * (cols + 1) + j;
        const b = a + cols + 1;
        tri(a, a + 1, b);
        tri(a + 1, b + 1, b);
      }
    }
  }

  /**
   * Smooth vertical loft through elliptical rings (bottom to top): each ring is its height `y`, half widths `rx` /
   * `rz` and an optional centre shift `dz` (chest or toe forward). Normals follow the surface, so torsos, legs and
   * robes shade as one rounded form. `caps` closes the first and last ring.
   */
  loft(cx: number, cz: number, rings: readonly Ring[], sides: number, s: Style, caps = true): void {
    const n = rings.length;
    const start = this.pos.length / 3;
    const pt = (r: Ring, i: number): Vec3 => {
      const a = (i / sides) * Math.PI * 2;
      return [cx + Math.cos(a) * r.rx, r.y, cz + (r.dz ?? 0) + Math.sin(a) * r.rz];
    };
    for (let j = 0; j < n; j++) {
      const r = rings[j] as Ring;
      const lo = rings[Math.max(0, j - 1)] as Ring;
      const hi = rings[Math.min(n - 1, j + 1)] as Ring;
      for (let i = 0; i <= sides; i++) {
        const p = pt(r, i);
        const along = sub(pt(hi, i), pt(lo, i));
        const around = sub(pt(r, i + 1), pt(r, i - 1));
        const c = cross(along, around);
        const l = Math.hypot(c[0], c[1], c[2]) || 1;
        this.vertex(p, [c[0] / l, c[1] / l, c[2] / l], s);
      }
    }
    for (let j = 0; j < n - 1; j++) {
      for (let i = 0; i < sides; i++) {
        const a = start + j * (sides + 1) + i;
        const b = a + sides + 1;
        this.idx.push(a, b, b + 1, a, b + 1, a + 1);
      }
    }
    if (!caps) return;
    for (const [r, up] of [
      [rings[n - 1] as Ring, 1],
      [rings[0] as Ring, -1],
    ] as const) {
      const c = this.vertex([cx, r.y, cz + (r.dz ?? 0)], [0, up, 0], s);
      const ring = this.pos.length / 3;
      for (let i = 0; i < sides; i++) this.vertex(pt(r, i), [0, up, 0], s);
      for (let i = 0; i < sides; i++) {
        const j = (i + 1) % sides;
        if (up > 0) this.idx.push(c, ring + j, ring + i);
        else this.idx.push(c, ring + i, ring + j);
      }
    }
  }

  /** Straight tube between two points with radii `r0` / `r1` (elliptical via `sx`/`sz` in the ring's own axes). */
  tube(a: Vec3, b: Vec3, r0: number, r1: number, sides: number, s: Style, caps = true, sx = 1, sz = 1): void {
    const axis = sub(b, a);
    const len = Math.hypot(axis[0], axis[1], axis[2]) || 1;
    const w: Vec3 = [axis[0] / len, axis[1] / len, axis[2] / len];
    const ref: Vec3 = Math.abs(w[1]) < 0.9 ? [0, 1, 0] : [0, 0, 1];
    const u0 = cross(ref, w);
    const ul = Math.hypot(u0[0], u0[1], u0[2]) || 1;
    const u: Vec3 = [u0[0] / ul, u0[1] / ul, u0[2] / ul];
    const v = cross(w, u);
    const slope = (r0 - r1) / len;
    const start = this.pos.length / 3;
    const ringPoint = (c: Vec3, r: number, ang: number): Vec3 => {
      const x = Math.cos(ang) * r * sx;
      const z = Math.sin(ang) * r * sz;
      return [c[0] + u[0] * x + v[0] * z, c[1] + u[1] * x + v[1] * z, c[2] + u[2] * x + v[2] * z];
    };
    for (let i = 0; i <= sides; i++) {
      const ang = (i / sides) * Math.PI * 2;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const nl = Math.hypot(1, slope);
      const n: Vec3 = [
        (u[0] * ca + v[0] * sa + w[0] * slope) / nl,
        (u[1] * ca + v[1] * sa + w[1] * slope) / nl,
        (u[2] * ca + v[2] * sa + w[2] * slope) / nl,
      ];
      this.vertex(ringPoint(a, r0, ang), n, s);
      this.vertex(ringPoint(b, r1, ang), n, s);
    }
    for (let i = 0; i < sides; i++) {
      const k = start + i * 2;
      this.idx.push(k, k + 3, k + 1, k, k + 2, k + 3);
    }
    if (!caps) return;
    for (const [c, r, d] of [
      [b, r1, 1],
      [a, r0, -1],
    ] as const) {
      const n: Vec3 = [w[0] * d, w[1] * d, w[2] * d];
      const mid = this.vertex(c, n, s);
      const ring = this.pos.length / 3;
      for (let i = 0; i < sides; i++) this.vertex(ringPoint(c, r, (i / sides) * Math.PI * 2), n, s);
      for (let i = 0; i < sides; i++) {
        const j = (i + 1) % sides;
        if (d > 0) this.idx.push(mid, ring + i, ring + j);
        else this.idx.push(mid, ring + j, ring + i);
      }
    }
  }

  /** Quad whose winding and normal follow `outward`, whatever the corner order given. */
  facedQuad(a: Vec3, b: Vec3, c: Vec3, d: Vec3, outward: Vec3, s: Style): void {
    const u: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const v: Vec3 = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
    let n: Vec3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const l = Math.hypot(n[0], n[1], n[2]);
    n = l < 1e-9 ? outward : [n[0] / l, n[1] / l, n[2] / l];
    if (n[0] * outward[0] + n[1] * outward[1] + n[2] * outward[2] < 0) {
      this.quad(a, d, c, b, [-n[0], -n[1], -n[2]], s);
    } else {
      this.quad(a, b, c, d, n, s);
    }
  }

  /**
   * Side-profile prism: the region between the `bottom` and `top` polylines (points are [z, y], z non-decreasing,
   * equal z at consecutive bottom points makes a vertical step) extruded along X from `xa` to `xb`.
   * Emits the top surface, the outer X faces selected by `faces`, the underside where the bottom rises above its
   * lowest level (wheel arches), the steps and the end caps. All normals face away from the solid.
   */
  profilePrism(o: {
    xa: number;
    xb: number;
    top: ReadonlyArray<readonly [number, number]>;
    bottom: ReadonlyArray<readonly [number, number]>;
    style: Style;
    side?: Style;
    under?: Style;
    faces?: { minusX?: boolean; plusX?: boolean; ends?: boolean };
  }): void {
    const eps = 1e-5;
    const { xa, xb, top, bottom } = o;
    const side = o.side ?? o.style;
    const under = o.under ?? side;
    const faces = o.faces ?? {};
    const yAt = (poly: ReadonlyArray<readonly [number, number]>, za: number, zb: number, z: number): number => {
      for (let i = 0; i + 1 < poly.length; i++) {
        const p = poly[i] as readonly [number, number];
        const q = poly[i + 1] as readonly [number, number];
        if (q[0] - p[0] > eps && p[0] <= za + eps && q[0] >= zb - eps) {
          return p[1] + ((q[1] - p[1]) * (z - p[0])) / (q[0] - p[0]);
        }
      }
      const last = poly[poly.length - 1] as readonly [number, number];
      return last[1];
    };
    const zs: number[] = [];
    for (const [z] of [...top, ...bottom]) {
      if (!zs.some((e) => Math.abs(e - z) < eps)) zs.push(z);
    }
    zs.sort((p, q) => p - q);
    const baseline = Math.min(...bottom.map((p) => p[1]));
    for (let i = 0; i + 1 < zs.length; i++) {
      const za = zs[i] as number;
      const zb = zs[i + 1] as number;
      const ta = yAt(top, za, zb, za);
      const tb = yAt(top, za, zb, zb);
      const ba = yAt(bottom, za, zb, za);
      const bb = yAt(bottom, za, zb, zb);
      const dz = zb - za;
      const tl = Math.hypot(dz, tb - ta);
      this.facedQuad([xa, ta, za], [xa, tb, zb], [xb, tb, zb], [xb, ta, za], [0, dz / tl, -(tb - ta) / tl], o.style);
      if (ta - ba > eps || tb - bb > eps) {
        if (faces.plusX) this.facedQuad([xb, ba, za], [xb, bb, zb], [xb, tb, zb], [xb, ta, za], [1, 0, 0], side);
        if (faces.minusX) this.facedQuad([xa, ba, za], [xa, bb, zb], [xa, tb, zb], [xa, ta, za], [-1, 0, 0], side);
      }
      if (ba > baseline + eps || bb > baseline + eps) {
        const bl = Math.hypot(dz, bb - ba);
        this.facedQuad([xa, ba, za], [xa, bb, zb], [xb, bb, zb], [xb, ba, za], [0, -dz / bl, (bb - ba) / bl], under);
      }
    }
    for (let i = 0; i + 1 < bottom.length; i++) {
      const p = bottom[i] as readonly [number, number];
      const q = bottom[i + 1] as readonly [number, number];
      if (Math.abs(q[0] - p[0]) < eps && Math.abs(q[1] - p[1]) > eps) {
        const dir: Vec3 = [0, 0, q[1] > p[1] ? 1 : -1];
        this.facedQuad([xa, p[1], p[0]], [xb, p[1], p[0]], [xb, q[1], p[0]], [xa, q[1], p[0]], dir, under);
      }
    }
    if (faces.ends) {
      const z0 = zs[0] as number;
      const z1 = zs[zs.length - 1] as number;
      const f0 = yAt(top, z0, z0, z0);
      const f1 = top[top.length - 1]?.[1] ?? 0;
      const b0 = bottom[0]?.[1] ?? 0;
      const b1 = bottom[bottom.length - 1]?.[1] ?? 0;
      if (f0 - b0 > eps) this.facedQuad([xa, b0, z0], [xb, b0, z0], [xb, f0, z0], [xa, f0, z0], [0, 0, -1], o.style);
      if (f1 - b1 > eps) this.facedQuad([xa, b1, z1], [xb, b1, z1], [xb, f1, z1], [xa, f1, z1], [0, 0, 1], o.style);
    }
  }

  /** Cylinder along the X axis (wheels), centred at (cx, cy, cz). */
  cylinderX(cx: number, cy: number, cz: number, r: number, halfWidth: number, sides: number, s: Style): void {
    const start = this.pos.length / 3;
    for (let i = 0; i <= sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      const cy2 = Math.cos(a);
      const cz2 = Math.sin(a);
      this.vertex([cx - halfWidth, cy + cy2 * r, cz + cz2 * r], [0, cy2, cz2], s);
      this.vertex([cx + halfWidth, cy + cy2 * r, cz + cz2 * r], [0, cy2, cz2], s);
    }
    for (let i = 0; i < sides; i++) {
      const a = start + i * 2;
      this.idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
    for (const side of [-1, 1]) {
      const c = this.vertex([cx + side * halfWidth, cy, cz], [side, 0, 0], s);
      const ring = this.pos.length / 3;
      for (let i = 0; i < sides; i++) {
        const a = (i / sides) * Math.PI * 2;
        this.vertex([cx + side * halfWidth, cy + Math.cos(a) * r, cz + Math.sin(a) * r], [side, 0, 0], s);
      }
      for (let i = 0; i < sides; i++) this.idx.push(c, ring + i, ring + ((i + 1) % sides));
    }
  }

  build(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('normal', new BufferAttribute(new Float32Array(this.nrm), 3));
    g.setAttribute('color', new BufferAttribute(new Float32Array(this.col), 3));
    g.setAttribute('part', new BufferAttribute(new Float32Array(this.part), 1));
    g.setAttribute('rig', new BufferAttribute(new Float32Array(this.rig), 3));
    const count = this.pos.length / 3;
    g.setIndex(new BufferAttribute(count > 65535 ? new Uint32Array(this.idx) : new Uint16Array(this.idx), 1));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}
