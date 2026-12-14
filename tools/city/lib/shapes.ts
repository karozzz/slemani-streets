import earcut from 'earcut';
import type { XZ } from './geom.ts';
import type { MeshBuilder } from './mesh.ts';

/** Primitive builders for landmark generators. All emit into a MeshBuilder with a facade attribute. */
export type RGB = readonly [number, number, number];
type V3 = [number, number, number];

const UP: V3 = [0, 1, 0];
const DOWN: V3 = [0, -1, 0];

function rotY(x: number, z: number, yaw: number): [number, number] {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return [x * c + z * s, -x * s + z * c];
}

/** Axis-aligned (then yawed) box with flat-shaded faces. */
export function box(
  m: MeshBuilder,
  cx: number,
  y0: number,
  cz: number,
  sx: number,
  sy: number,
  sz: number,
  yaw: number,
  color: RGB,
  facade: readonly number[],
  bottom = false,
): void {
  const hx = sx / 2;
  const hz = sz / 2;
  const corner = (x: number, z: number): [number, number] => {
    const [rx, rz] = rotY(x, z, yaw);
    return [cx + rx, cz + rz];
  };
  const faces: Array<{ n: V3; pts: Array<[number, number, number]> }> = [];
  const c = [corner(-hx, -hz), corner(hx, -hz), corner(hx, hz), corner(-hx, hz)] as Array<[number, number]>;
  for (let i = 0; i < 4; i++) {
    const a = c[i] as [number, number];
    const b = c[(i + 1) % 4] as [number, number];
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const len = Math.hypot(dx, dz) || 1;
    faces.push({
      n: [dz / len, 0, -dx / len],
      pts: [
        [a[0], y0, a[1]],
        [b[0], y0, b[1]],
        [b[0], y0 + sy, b[1]],
        [a[0], y0 + sy, a[1]],
      ],
    });
  }
  faces.push({ n: UP, pts: c.map(([x, z]) => [x, y0 + sy, z] as [number, number, number]) });
  if (bottom) faces.push({ n: DOWN, pts: c.map(([x, z]) => [x, y0, z] as [number, number, number]) });
  for (const f of faces) {
    const ids = f.pts.map(([x, y, z]) => m.vertex(x, y, z, f.n, color, facade));
    m.tri(ids[0] as number, ids[1] as number, ids[2] as number, f.n);
    m.tri(ids[0] as number, ids[2] as number, ids[3] as number, f.n);
  }
}

/** Vertical prism (cylinder approximation) with smooth side normals and a flat top cap. */
export function cylinder(
  m: MeshBuilder,
  cx: number,
  y0: number,
  cz: number,
  r0: number,
  r1: number,
  h: number,
  sides: number,
  color: RGB,
  facade: readonly number[],
  cap = true,
): void {
  const lower: number[] = [];
  const upper: number[] = [];
  for (let i = 0; i < sides; i++) {
    const a = (i / sides) * Math.PI * 2;
    const nx = Math.cos(a);
    const nz = Math.sin(a);
    const slope = (r0 - r1) / h;
    const nl = Math.hypot(1, slope);
    const n: V3 = [nx / nl, slope / nl, nz / nl];
    lower.push(m.vertex(cx + nx * r0, y0, cz + nz * r0, n, color, facade));
    upper.push(m.vertex(cx + nx * r1, y0 + h, cz + nz * r1, n, color, facade));
  }
  for (let i = 0; i < sides; i++) {
    const j = (i + 1) % sides;
    const a = ((i + 0.5) / sides) * Math.PI * 2;
    const facing: V3 = [Math.cos(a), 0, Math.sin(a)];
    m.tri(lower[i] as number, lower[j] as number, upper[j] as number, facing);
    m.tri(lower[i] as number, upper[j] as number, upper[i] as number, facing);
  }
  if (cap && r1 > 0.001) {
    const centre = m.vertex(cx, y0 + h, cz, UP, color, facade);
    const ring: number[] = [];
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      ring.push(m.vertex(cx + Math.cos(a) * r1, y0 + h, cz + Math.sin(a) * r1, UP, color, facade));
    }
    for (let i = 0; i < sides; i++) m.tri(centre, ring[i] as number, ring[(i + 1) % sides] as number, UP);
  }
}

/**
 * Dome from a radial profile: `profile(t)` returns (radius factor, height factor) for t ∈ [0, 1] from the base
 * ring (t = 0) to the apex (t = 1). Smooth normals from the profile tangent.
 */
export function dome(
  m: MeshBuilder,
  cx: number,
  y0: number,
  cz: number,
  r: number,
  h: number,
  rings: number,
  sides: number,
  color: RGB,
  facade: readonly number[],
  profile: (t: number) => [number, number] = (t) => [Math.cos((t * Math.PI) / 2), Math.sin((t * Math.PI) / 2)],
): void {
  const grid: number[][] = [];
  for (let k = 0; k <= rings; k++) {
    const t = k / rings;
    const [pr, ph] = profile(t);
    const [pr2, ph2] = profile(Math.min(1, t + 0.01));
    const [pr0, ph0] = profile(Math.max(0, t - 0.01));
    const dr = (pr2 - pr0) * r;
    const dh = (ph2 - ph0) * h;
    const row: number[] = [];
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      // Outward normal perpendicular to the profile tangent (dr, dh).
      let nr = dh;
      let ny = -dr;
      const nl = Math.hypot(nr, ny) || 1;
      nr /= nl;
      ny /= nl;
      row.push(m.vertex(cx + ca * pr * r, y0 + ph * h, cz + sa * pr * r, [ca * nr, ny, sa * nr], color, facade));
    }
    grid.push(row);
  }
  for (let k = 0; k < rings; k++) {
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      const a = ((i + 0.5) / sides) * Math.PI * 2;
      const t = (k + 0.5) / rings;
      const facing: V3 = [Math.cos(a) * Math.cos(t * 1.4), Math.sin(t * 1.4), Math.sin(a) * Math.cos(t * 1.4)];
      const r0 = grid[k] as number[];
      const r1 = grid[k + 1] as number[];
      m.tri(r0[i] as number, r0[j] as number, r1[j] as number, facing);
      m.tri(r0[i] as number, r1[j] as number, r1[i] as number, facing);
    }
  }
}

/** Pointed (Persian/Ottoman-like) dome profile: slightly bulging, rising to a point. */
export function pointedDomeProfile(t: number): [number, number] {
  const a = (t * Math.PI) / 2;
  const radius = Math.cos(a) * (1 + 0.06 * Math.sin(t * Math.PI));
  const height = Math.sin(a) * (0.9 + 0.1 * t * t);
  return [Math.max(0, radius * (1 - t * t * 0.08)), height];
}

/** Parapet wall thickness: the roof deck and the parapet's inner face sit this far inside the outline. */
export const PARAPET_THICKNESS = 0.25;
const MIN_INSET_EDGE = 0.3;
/** 1 + cos(turn); below this a corner is a spike whose miter would shoot far past the wall. */
const MIN_MITER_K = 0.3;

function signedArea2(ring: readonly XZ[]): number {
  let s = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i] as XZ;
    const b = ring[(i + 1) % ring.length] as XZ;
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s;
}

function cross(o: XZ, a: XZ, b: XZ): number {
  return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
}

function segmentsCross(a: XZ, b: XZ, c: XZ, d: XZ): boolean {
  const d1 = cross(c, d, a);
  const d2 = cross(c, d, b);
  const d3 = cross(a, b, c);
  const d4 = cross(a, b, d);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

/**
 * Every ring (outer + holes) moved `d` metres into the roof, vertex for vertex (miter joins), or null when the
 * footprint can't take it robustly: short edges, spikes, edges that flip (too narrow) or rings that cross.
 */
export function insetRings(rings: readonly (readonly XZ[])[], d: number): XZ[][] | null {
  const out: XZ[][] = [];
  for (let ri = 0; ri < rings.length; ri++) {
    const ring = rings[ri] as readonly XZ[];
    const n = ring.length;
    if (n < 3) return null;
    const area = signedArea2(ring);
    const s = (ri === 0) === area > 0 ? 1 : -1;
    const normals: XZ[] = [];
    for (let i = 0; i < n; i++) {
      const a = ring[i] as XZ;
      const c = ring[(i + 1) % n] as XZ;
      const len = Math.hypot(c[0] - a[0], c[1] - a[1]);
      if (len < MIN_INSET_EDGE) return null;
      normals.push([((c[1] - a[1]) / len) * s, (-(c[0] - a[0]) / len) * s]);
    }
    const inset: XZ[] = [];
    for (let i = 0; i < n; i++) {
      const p = ring[i] as XZ;
      const n1 = normals[(i + n - 1) % n] as XZ;
      const n2 = normals[i] as XZ;
      const k = 1 + n1[0] * n2[0] + n1[1] * n2[1];
      if (k < MIN_MITER_K) return null;
      inset.push([p[0] - (d * (n1[0] + n2[0])) / k, p[1] - (d * (n1[1] + n2[1])) / k]);
    }
    for (let i = 0; i < n; i++) {
      const a = ring[i] as XZ;
      const c = ring[(i + 1) % n] as XZ;
      const ia = inset[i] as XZ;
      const ic = inset[(i + 1) % n] as XZ;
      if ((c[0] - a[0]) * (ic[0] - ia[0]) + (c[1] - a[1]) * (ic[1] - ia[1]) <= 0) return null;
    }
    if (signedArea2(inset) * area <= 0) return null;
    out.push(inset);
  }
  // ponytail: O(edges²) crossing check per footprint; fine for building outlines (tens of vertices).
  const segs: Array<[XZ, XZ]> = out.flatMap((r) => r.map((p, i): [XZ, XZ] => [p, r[(i + 1) % r.length] as XZ]));
  for (let i = 0; i < segs.length; i++) {
    for (let j = i + 1; j < segs.length; j++) {
      const [a, b] = segs[i] as [XZ, XZ];
      const [c, e] = segs[j] as [XZ, XZ];
      if (segmentsCross(a, b, c, e)) return null;
    }
  }
  return out;
}

/**
 * Flat-roofed extrusion of a footprint (outer ring + holes) with outward-facing walls. With a parapet, the roof deck
 * sits `parapet` under the wall top inside a `PARAPET_THICKNESS` wall with a coping cap; footprints too small or
 * awkward to inset keep a zero-thickness parapet on the outline. Returns whether the thick parapet was built.
 */
export function extrude(
  m: MeshBuilder,
  rings: readonly (readonly XZ[])[],
  base: number,
  top: number,
  wall: RGB,
  roof: RGB,
  facade: readonly number[],
  parapet = 0,
): boolean {
  const deck = top - parapet;
  const inner = parapet > 0 ? insetRings(rings, PARAPET_THICKNESS) : null;
  rings.forEach((ring, ri) => {
    const ccw = signedArea2(ring) > 0;
    const outward = ri === 0 ? ccw : !ccw;
    const inRing = inner?.[ri] ?? ring;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i] as XZ;
      const c = ring[(i + 1) % ring.length] as XZ;
      const dx = c[0] - a[0];
      const dz = c[1] - a[1];
      const len = Math.hypot(dx, dz);
      if (len < 0.05) continue;
      const s = outward ? 1 : -1;
      const n: V3 = [(dz / len) * s, 0, (-dx / len) * s];
      const v0 = m.vertex(a[0], base, a[1], n, wall, facade);
      const v1 = m.vertex(c[0], base, c[1], n, wall, facade);
      const v2 = m.vertex(c[0], top, c[1], n, wall, facade);
      const v3 = m.vertex(a[0], top, a[1], n, wall, facade);
      m.tri(v0, v1, v2, n);
      m.tri(v0, v2, v3, n);
      if (parapet <= 0) continue;
      const ia = inRing[i] as XZ;
      const ic = inRing[(i + 1) % ring.length] as XZ;
      const ni: V3 = [-n[0], 0, -n[2]];
      const i0 = m.vertex(ia[0], deck, ia[1], ni, wall, facade);
      const i1 = m.vertex(ic[0], deck, ic[1], ni, wall, facade);
      const i2 = m.vertex(ic[0], top, ic[1], ni, wall, facade);
      const i3 = m.vertex(ia[0], top, ia[1], ni, wall, facade);
      m.tri(i1, i0, i3, ni);
      m.tri(i1, i3, i2, ni);
      if (!inner) continue;
      const c0 = m.vertex(a[0], top, a[1], UP, wall, facade);
      const c1 = m.vertex(c[0], top, c[1], UP, wall, facade);
      const c2 = m.vertex(ic[0], top, ic[1], UP, wall, facade);
      const c3 = m.vertex(ia[0], top, ia[1], UP, wall, facade);
      m.tri(c0, c1, c2, UP);
      m.tri(c0, c2, c3, UP);
    }
  });
  const flat: number[] = [];
  const holes: number[] = [];
  (inner ?? rings).forEach((ring, ri) => {
    if (ri > 0) holes.push(flat.length / 2);
    for (const [x, z] of ring) flat.push(x, z);
  });
  const tris = earcut(flat, holes, 2);
  const start = m.vertexCount;
  for (let i = 0; i < flat.length; i += 2) m.vertex(flat[i] ?? 0, deck, flat[i + 1] ?? 0, UP, roof, facade);
  for (let i = 0; i < tris.length; i += 3) {
    m.tri(start + (tris[i] ?? 0), start + (tris[i + 1] ?? 0), start + (tris[i + 2] ?? 0), UP);
  }
  return inner !== null;
}

/** Flat polygon (e.g. a flag stripe or a sun) in a vertical plane: points are (u, v) in the plane. */
export function verticalPolygon(
  m: MeshBuilder,
  origin: readonly [number, number, number],
  uDir: readonly [number, number],
  points: ReadonlyArray<readonly [number, number]>,
  color: RGB,
  facade: readonly number[],
  offset = 0,
): void {
  const n: V3 = [-uDir[1], 0, uDir[0]];
  for (const side of [1, -1]) {
    const nn: V3 = [n[0] * side, 0, n[2] * side];
    const flat: number[] = [];
    for (const [u, v] of points) flat.push(u, v);
    const tris = earcut(flat, [], 2);
    const start = m.vertexCount;
    for (const [u, v] of points) {
      m.vertex(
        origin[0] + uDir[0] * u + nn[0] * offset,
        origin[1] + v,
        origin[2] + uDir[1] * u + nn[2] * offset,
        nn,
        color,
        facade,
      );
    }
    for (let i = 0; i < tris.length; i += 3) {
      m.tri(start + (tris[i] ?? 0), start + (tris[i + 1] ?? 0), start + (tris[i + 2] ?? 0), nn);
    }
  }
}

/** Square-section beam between two 3D points (any orientation), flat-shaded. */
export function beam(
  m: MeshBuilder,
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  thickness: number,
  color: RGB,
  facade: readonly number[],
): void {
  const d: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const len = Math.hypot(d[0], d[1], d[2]);
  if (len < 1e-4) return;
  const t: V3 = [d[0] / len, d[1] / len, d[2] / len];
  // Two perpendicular axes.
  const ref: V3 = Math.abs(t[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const cross = (u: V3, v: V3): V3 => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const norm = (u: V3): V3 => {
    const l = Math.hypot(u[0], u[1], u[2]) || 1;
    return [u[0] / l, u[1] / l, u[2] / l];
  };
  const u = norm(cross(t, ref));
  const w = norm(cross(t, u));
  const h = thickness / 2;
  const corner = (p: readonly [number, number, number], su: number, sw: number): V3 => [
    p[0] + (u[0] * su + w[0] * sw) * h,
    p[1] + (u[1] * su + w[1] * sw) * h,
    p[2] + (u[2] * su + w[2] * sw) * h,
  ];
  const sides: Array<[number, number, number, number]> = [
    [1, 1, 1, -1],
    [1, -1, -1, -1],
    [-1, -1, -1, 1],
    [-1, 1, 1, 1],
  ];
  for (const [su0, sw0, su1, sw1] of sides) {
    const n = norm([
      u[0] * (su0 + su1) + w[0] * (sw0 + sw1),
      u[1] * (su0 + su1) + w[1] * (sw0 + sw1),
      u[2] * (su0 + su1) + w[2] * (sw0 + sw1),
    ]);
    const p0 = corner(a, su0, sw0);
    const p1 = corner(a, su1, sw1);
    const p2 = corner(b, su1, sw1);
    const p3 = corner(b, su0, sw0);
    const ids = [p0, p1, p2, p3].map((p) => m.vertex(p[0], p[1], p[2], n, color, facade));
    m.tri(ids[0] as number, ids[1] as number, ids[2] as number, n);
    m.tri(ids[0] as number, ids[2] as number, ids[3] as number, n);
  }
}

/**
 * Flat extruded crescent: two matching arcs (`outer`, `inner`, same length, meeting at the tips) in a plane with
 * normal +z (arcs are around circle centres at x = 0, heights `centres`), `thickness` thick, then yawed about y and moved to (cx, cz). Points are (x across, y absolute height).
 */
export function extrudeCrescent(
  m: MeshBuilder,
  cx: number,
  baseY: number,
  cz: number,
  outer: readonly (readonly [number, number])[],
  inner: readonly (readonly [number, number])[],
  centres: { readonly outer: number; readonly inner: number },
  thickness: number,
  yaw: number,
  color: RGB,
  facade: readonly number[],
): void {
  const h = thickness / 2;
  const at = (x: number, y: number, z: number): V3 => {
    const [rx, rz] = rotY(x, z, yaw);
    return [cx + rx, baseY + y, cz + rz];
  };
  const dir = (x: number, z: number): V3 => {
    const [rx, rz] = rotY(x, z, yaw);
    return [rx, 0, rz];
  };
  const n = outer.length;
  const face = (z: number): { o: number[]; i: number[] } => {
    const o: number[] = [];
    const i: number[] = [];
    for (let k = 0; k < n; k++) {
      const [ox, oy] = outer[k] as readonly [number, number];
      const [ix, iy] = inner[k] as readonly [number, number];
      o.push(m.vertex(...at(ox, oy, z), dir(0, Math.sign(z)), color, facade));
      i.push(m.vertex(...at(ix, iy, z), dir(0, Math.sign(z)), color, facade));
    }
    return { o, i };
  };
  const front = face(h);
  const back = face(-h);
  const nf = dir(0, 1);
  const nb = dir(0, -1);
  for (let k = 0; k < n - 1; k++) {
    m.tri(front.o[k] as number, front.i[k] as number, front.i[k + 1] as number, nf);
    m.tri(front.o[k] as number, front.i[k + 1] as number, front.o[k + 1] as number, nf);
    m.tri(back.o[k] as number, back.i[k] as number, back.i[k + 1] as number, nb);
    m.tri(back.o[k] as number, back.i[k + 1] as number, back.o[k + 1] as number, nb);
  }
  const rim = (ring: readonly (readonly [number, number])[], sign: number, centreY: number): void => {
    for (let k = 0; k < n - 1; k++) {
      const [x0, y0] = ring[k] as readonly [number, number];
      const [x1, y1] = ring[k + 1] as readonly [number, number];
      const mx = (x0 + x1) / 2;
      const my = (y0 + y1) / 2 - centreY;
      const len = Math.hypot(mx, my) || 1;
      const nn = dir((sign * mx) / len, 0);
      const f: V3 = [nn[0], (sign * my) / len, nn[2]];
      const a0 = m.vertex(...at(x0, y0, h), f, color, facade);
      const b0 = m.vertex(...at(x0, y0, -h), f, color, facade);
      const a1 = m.vertex(...at(x1, y1, h), f, color, facade);
      const b1 = m.vertex(...at(x1, y1, -h), f, color, facade);
      m.tri(a0, b0, b1, f);
      m.tri(a0, b1, a1, f);
    }
  };
  rim(outer, 1, centres.outer);
  rim(inner, -1, centres.inner);
}

/** Full sphere (rings × sides), smooth normals. */
export function sphere(
  m: MeshBuilder,
  cx: number,
  cy: number,
  cz: number,
  r: number,
  rings: number,
  sides: number,
  color: RGB,
  facade: readonly number[],
): void {
  dome(m, cx, cy - r, cz, r, 2 * r, rings, sides, color, facade, (t) => [
    Math.sin(Math.PI * t),
    (1 - Math.cos(Math.PI * t)) / 2,
  ]);
}
