import { BufferAttribute, BufferGeometry, ShapeUtils, Vector2 } from 'three/webgpu';

/**
 * Procedural mesh kit for runtime landmark models (ADR-028). Everything is built in a local frame
 * (u = long axis, y up, v = short axis, origin at the footprint centre on the ground) and placed in the world by
 * `toGeometry`. Every vertex carries a colour and `_surface` = (roughness, glass, emissive) for LandmarkMaterial.
 */
export type RGB = readonly [number, number, number];
export type UV = readonly [number, number];

/** Surface presets: roughness, glass (fresnel sky reflection), emissive. */
export interface Surface {
  readonly roughness: number;
  readonly glass: number;
  readonly emissive: number;
}

export const MATTE: Surface = { roughness: 0.85, glass: 0, emissive: 0 };
export const PAINTED: Surface = { roughness: 0.55, glass: 0, emissive: 0 };
export const GLASS: Surface = { roughness: 0.18, glass: 1, emissive: 0 };

export interface Frame {
  readonly cx: number;
  readonly cz: number;
  readonly groundY: number;
  /** Long-axis angle in the x–z plane (u axis = (cos, sin)). */
  readonly angle: number;
}

export class LandmarkKit {
  private readonly pos: number[] = [];
  private readonly nrm: number[] = [];
  private readonly col: number[] = [];
  private readonly srf: number[] = [];
  private readonly idx: number[] = [];

  get vertexCount(): number {
    return this.pos.length / 3;
  }

  get triangleCount(): number {
    return this.idx.length / 3;
  }

  vertex(u: number, y: number, v: number, nu: number, ny: number, nv: number, c: RGB, s: Surface): number {
    this.pos.push(u, y, v);
    const l = Math.hypot(nu, ny, nv) || 1;
    this.nrm.push(nu / l, ny / l, nv / l);
    this.col.push(c[0], c[1], c[2]);
    this.srf.push(s.roughness, s.glass, s.emissive);
    return this.pos.length / 3 - 1;
  }

  triangle(a: number, b: number, c: number): void {
    this.idx.push(a, b, c);
  }

  /**
   * Quad a-b-c-d (counter-clockwise seen from outside). Normals are per corner so curved strips stay smooth;
   * pass the same normal four times for a flat face.
   */
  quad(
    a: readonly [number, number, number],
    b: readonly [number, number, number],
    c: readonly [number, number, number],
    d: readonly [number, number, number],
    na: readonly [number, number, number],
    nb: readonly [number, number, number],
    nc: readonly [number, number, number],
    nd: readonly [number, number, number],
    col: RGB,
    s: Surface,
  ): void {
    const i = this.vertex(a[0], a[1], a[2], na[0], na[1], na[2], col, s);
    this.vertex(b[0], b[1], b[2], nb[0], nb[1], nb[2], col, s);
    this.vertex(c[0], c[1], c[2], nc[0], nc[1], nc[2], col, s);
    this.vertex(d[0], d[1], d[2], nd[0], nd[1], nd[2], col, s);
    // Wind the quad so its front face points along the given normals (any corner order works).
    let f = faceNormal(a, b, c);
    if (Math.hypot(f[0], f[1], f[2]) < 1e-9) f = faceNormal(a, c, d);
    const dot =
      f[0] * (na[0] + nb[0] + nc[0] + nd[0]) +
      f[1] * (na[1] + nb[1] + nc[1] + nd[1]) +
      f[2] * (na[2] + nb[2] + nc[2] + nd[2]);
    if (dot >= 0) this.idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
    else this.idx.push(i, i + 2, i + 1, i, i + 3, i + 2);
  }

  /** Flat quad with one normal computed from its corners. */
  flatQuad(
    a: readonly [number, number, number],
    b: readonly [number, number, number],
    c: readonly [number, number, number],
    d: readonly [number, number, number],
    col: RGB,
    s: Surface,
  ): void {
    const n = faceNormal(a, b, c);
    this.quad(a, b, c, d, n, n, n, n, col, s);
  }

  /**
   * Vertical band between two plan rings at heights y0 / y1 (rings: same length, counter-clockwise seen from
   * above, i.e. u→v), with smooth outward normals given per ring point. `colorAt(i)` colours each segment.
   */
  band(
    lower: readonly UV[],
    upper: readonly UV[],
    nLower: readonly UV[],
    nUpper: readonly UV[],
    y0: number,
    y1: number,
    colorAt: (i: number) => RGB,
    s: Surface,
    tilt = 0,
  ): void {
    const n = lower.length;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const l0 = lower[i] as UV;
      const l1 = lower[j] as UV;
      const u0 = upper[i] as UV;
      const u1 = upper[j] as UV;
      const nl0 = nLower[i] as UV;
      const nl1 = nLower[j] as UV;
      const nu0 = nUpper[i] as UV;
      const nu1 = nUpper[j] as UV;
      // Seen from outside the ring runs right→left, so (i, j) bottom then (j, i) top is counter-clockwise.
      this.quad(
        [l1[0], y0, l1[1]],
        [l0[0], y0, l0[1]],
        [u0[0], y1, u0[1]],
        [u1[0], y1, u1[1]],
        [nl1[0], tilt, nl1[1]],
        [nl0[0], tilt, nl0[1]],
        [nu0[0], tilt, nu0[1]],
        [nu1[0], tilt, nu1[1]],
        colorAt(i),
        s,
      );
    }
  }

  /** Horizontal polygon (optionally with holes) at height y, facing up (or down). */
  cap(ring: readonly UV[], y: number, col: RGB, s: Surface, up = true, holes: ReadonlyArray<readonly UV[]> = []): void {
    const contour = ring.map(([u, v]) => new Vector2(u, v));
    const hs = holes.map((h) => h.map(([u, v]) => new Vector2(u, v)));
    const tris = ShapeUtils.triangulateShape(contour, hs);
    const all = [...contour, ...hs.flat()];
    const base = this.vertexCount;
    for (const p of all) this.vertex(p.x, y, p.y, 0, up ? 1 : -1, 0, col, s);
    for (const tri of tris) {
      const a = tri[0] as number;
      const b = tri[1] as number;
      const c = tri[2] as number;
      const pa = all[a] as Vector2;
      const pb = all[b] as Vector2;
      const pc = all[c] as Vector2;
      // y of (b − a) × (c − a) with x = u, z = v.
      const ny = (pb.y - pa.y) * (pc.x - pa.x) - (pb.x - pa.x) * (pc.y - pa.y);
      if (ny > 0 === up) this.idx.push(base + a, base + b, base + c);
      else this.idx.push(base + a, base + c, base + b);
    }
  }

  /** Axis-aligned (in the local frame) box rotated by `yaw` around its centre. */
  box(cu: number, cv: number, y0: number, y1: number, hu: number, hv: number, yaw: number, col: RGB, s: Surface): void {
    const c = Math.cos(yaw);
    const sn = Math.sin(yaw);
    const P = (du: number, dv: number): UV => [cu + du * c - dv * sn, cv + du * sn + dv * c];
    const ring = [P(-hu, -hv), P(hu, -hv), P(hu, hv), P(-hu, hv)];
    const normals: UV[] = [
      [sn, -c],
      [c, sn],
      [-sn, c],
      [-c, -sn],
    ];
    for (let i = 0; i < 4; i++) {
      const a = ring[i] as UV;
      const b = ring[(i + 1) % 4] as UV;
      const n = normals[i] as UV;
      this.quad(
        [a[0], y0, a[1]],
        [b[0], y0, b[1]],
        [b[0], y1, b[1]],
        [a[0], y1, a[1]],
        [n[0], 0, n[1]],
        [n[0], 0, n[1]],
        [n[0], 0, n[1]],
        [n[0], 0, n[1]],
        col,
        s,
      );
    }
    this.cap(ring, y1, col, s, true);
    this.cap(ring, y0, col, s, false);
  }

  /** Vertical cylinder / cone frustum around (cu, cv). */
  cylinder(
    cu: number,
    cv: number,
    y0: number,
    r0: number,
    y1: number,
    r1: number,
    seg: number,
    col: RGB,
    s: Surface,
  ): void {
    const lower: UV[] = [];
    const upper: UV[] = [];
    const nrm: UV[] = [];
    for (let i = 0; i < seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      const c = Math.cos(a);
      const sn = Math.sin(a);
      lower.push([cu + c * r0, cv + sn * r0]);
      upper.push([cu + c * r1, cv + sn * r1]);
      nrm.push([c, sn]);
    }
    const slope = (r0 - r1) / Math.max(1e-3, y1 - y0);
    this.band(lower, upper, nrm, nrm, y0, y1, () => col, s, slope);
    if (r1 > 0.01) this.cap(upper, y1, col, s, true);
  }

  /**
   * Rectangular-section rib swept along a path in the vertical plane through the origin with direction
   * `dir` (unit, local u/v): path points are (r along dir, y). Width is across the plane, depth inside it.
   */
  sweep(dir: UV, path: readonly UV[], width: number, depth: number, col: RGB, s: Surface): void {
    const side: UV = [-dir[1], dir[0]];
    const hw = width / 2;
    const hd = depth / 2;
    const sections: Array<{ r: number; y: number; nr: number; ny: number }> = [];
    for (let i = 0; i < path.length; i++) {
      const prev = path[Math.max(0, i - 1)] as UV;
      const next = path[Math.min(path.length - 1, i + 1)] as UV;
      const tr = next[0] - prev[0];
      const ty = next[1] - prev[1];
      const l = Math.hypot(tr, ty) || 1;
      const p = path[i] as UV;
      // Outward normal in the plane: tangent rotated so it points away from the axis (r grows).
      let nr = ty / l;
      let ny = -tr / l;
      if (nr * Math.sign(p[0] || 1) < 0 || (Math.abs(p[0]) < 1e-6 && ny < 0)) {
        nr = -nr;
        ny = -ny;
      }
      sections.push({ r: p[0], y: p[1], nr, ny });
    }
    const P = (sec: { r: number; y: number; nr: number; ny: number }, o: number, w: number) =>
      [
        dir[0] * (sec.r + sec.nr * o) + side[0] * w,
        sec.y + sec.ny * o,
        dir[1] * (sec.r + sec.nr * o) + side[1] * w,
      ] as const;
    for (let i = 0; i + 1 < sections.length; i++) {
      const a = sections[i] as (typeof sections)[number];
      const b = sections[i + 1] as (typeof sections)[number];
      const outA = [dir[0] * a.nr, a.ny, dir[1] * a.nr] as const;
      const outB = [dir[0] * b.nr, b.ny, dir[1] * b.nr] as const;
      const inA = [-outA[0], -outA[1], -outA[2]] as const;
      const inB = [-outB[0], -outB[1], -outB[2]] as const;
      const sd = [side[0], 0, side[1]] as const;
      const sdn = [-side[0], 0, -side[1]] as const;
      // Outer face (+depth), inner face, and the two sides (quad() winds each to face its normal).
      this.quad(P(a, hd, hw), P(a, hd, -hw), P(b, hd, -hw), P(b, hd, hw), outA, outA, outB, outB, col, s);
      this.quad(P(a, -hd, -hw), P(a, -hd, hw), P(b, -hd, hw), P(b, -hd, -hw), inA, inA, inB, inB, col, s);
      this.quad(P(a, -hd, hw), P(a, hd, hw), P(b, hd, hw), P(b, -hd, hw), sd, sd, sd, sd, col, s);
      this.quad(P(a, hd, -hw), P(a, -hd, -hw), P(b, -hd, -hw), P(b, hd, -hw), sdn, sdn, sdn, sdn, col, s);
    }
  }

  /** World-space geometry: local (u, y, v) rotated by the frame angle and moved to its centre / ground. */
  toGeometry(frame: Frame): BufferGeometry {
    const c = Math.cos(frame.angle);
    const s = Math.sin(frame.angle);
    const n = this.vertexCount;
    const pos = new Float32Array(n * 3);
    const nrm = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const u = this.pos[i * 3] as number;
      const y = this.pos[i * 3 + 1] as number;
      const v = this.pos[i * 3 + 2] as number;
      pos[i * 3] = frame.cx + u * c - v * s;
      pos[i * 3 + 1] = frame.groundY + y;
      pos[i * 3 + 2] = frame.cz + u * s + v * c;
      const nu = this.nrm[i * 3] as number;
      const nv = this.nrm[i * 3 + 2] as number;
      nrm[i * 3] = nu * c - nv * s;
      nrm[i * 3 + 1] = this.nrm[i * 3 + 1] as number;
      nrm[i * 3 + 2] = nu * s + nv * c;
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(pos, 3));
    g.setAttribute('normal', new BufferAttribute(nrm, 3));
    g.setAttribute('color', new BufferAttribute(Float32Array.from(this.col), 3));
    g.setAttribute('_surface', new BufferAttribute(Float32Array.from(this.srf), 3));
    g.setIndex(new BufferAttribute(n > 65535 ? Uint32Array.from(this.idx) : Uint16Array.from(this.idx), 1));
    g.computeBoundingBox();
    g.computeBoundingSphere();
    return g;
  }
}

export function faceNormal(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  c: readonly [number, number, number],
): [number, number, number] {
  const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  return [
    (e1[1] as number) * (e2[2] as number) - (e1[2] as number) * (e2[1] as number),
    (e1[2] as number) * (e2[0] as number) - (e1[0] as number) * (e2[2] as number),
    (e1[0] as number) * (e2[1] as number) - (e1[1] as number) * (e2[0] as number),
  ];
}

/** Superellipse plan point and outward normal at parameter t ∈ [0, 1) (counter-clockwise u→v). */
export function superellipse(a: number, b: number, n: number, t: number): { p: UV; n: UV } {
  const ang = t * Math.PI * 2;
  const c = Math.cos(ang);
  const s = Math.sin(ang);
  const e = 2 / n;
  const u = a * Math.sign(c) * Math.abs(c) ** e;
  const v = b * Math.sign(s) * Math.abs(s) ** e;
  const gu = (Math.sign(u) * Math.abs(u / a) ** (n - 1)) / a;
  const gv = (Math.sign(v) * Math.abs(v / b) ** (n - 1)) / b;
  const l = Math.hypot(gu, gv) || 1;
  return { p: [u, v], n: [gu / l, gv / l] };
}
