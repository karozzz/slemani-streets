import { alemCrescentRings, type AlemLayout } from '../../content/landmarkModels';

/** Plain vertex data of an alem (or several), ready for a BufferGeometry. */
export interface AlemMeshData {
  readonly position: Float32Array;
  readonly normal: Float32Array;
  readonly index: Uint32Array;
}

type V3 = readonly [number, number, number];

class Accum {
  readonly pos: number[] = [];
  readonly nrm: number[] = [];
  readonly idx: number[] = [];

  vertex(p: V3, n: V3): number {
    this.pos.push(p[0], p[1], p[2]);
    this.nrm.push(n[0], n[1], n[2]);
    return this.pos.length / 3 - 1;
  }

  /** Triangle wound so that its geometric normal agrees with `facing`. */
  tri(a: number, b: number, c: number, facing: V3): void {
    const p = this.pos;
    const ux = (p[b * 3] as number) - (p[a * 3] as number);
    const uy = (p[b * 3 + 1] as number) - (p[a * 3 + 1] as number);
    const uz = (p[b * 3 + 2] as number) - (p[a * 3 + 2] as number);
    const vx = (p[c * 3] as number) - (p[a * 3] as number);
    const vy = (p[c * 3 + 1] as number) - (p[a * 3 + 1] as number);
    const vz = (p[c * 3 + 2] as number) - (p[a * 3 + 2] as number);
    const dot = (uy * vz - uz * vy) * facing[0] + (uz * vx - ux * vz) * facing[1] + (ux * vy - uy * vx) * facing[2];
    if (dot < 0) this.idx.push(a, c, b);
    else this.idx.push(a, b, c);
  }
}

function addRod(g: Accum, radius: number, length: number, sides: number): void {
  const lo: number[] = [];
  const hi: number[] = [];
  for (let i = 0; i < sides; i++) {
    const a = (i / sides) * Math.PI * 2;
    const n: V3 = [Math.cos(a), 0, Math.sin(a)];
    lo.push(g.vertex([n[0] * radius, 0, n[2] * radius], n));
    hi.push(g.vertex([n[0] * radius, length, n[2] * radius], n));
  }
  for (let i = 0; i < sides; i++) {
    const j = (i + 1) % sides;
    const a = ((i + 0.5) / sides) * Math.PI * 2;
    const f: V3 = [Math.cos(a), 0, Math.sin(a)];
    g.tri(lo[i] as number, lo[j] as number, hi[j] as number, f);
    g.tri(lo[i] as number, hi[j] as number, hi[i] as number, f);
  }
}

function addSphere(g: Accum, cy: number, radius: number, rings: number, sides: number): void {
  const grid: number[][] = [];
  for (let k = 0; k <= rings; k++) {
    const phi = (k / rings) * Math.PI;
    const row: number[] = [];
    for (let i = 0; i < (k === 0 || k === rings ? 1 : sides); i++) {
      const a = (i / sides) * Math.PI * 2;
      const n: V3 = [Math.sin(phi) * Math.cos(a), -Math.cos(phi), Math.sin(phi) * Math.sin(a)];
      row.push(g.vertex([n[0] * radius, cy + n[1] * radius, n[2] * radius], n));
    }
    grid.push(row);
  }
  const at = (k: number, i: number): number => {
    const row = grid[k] as number[];
    return row[row.length === 1 ? 0 : i % sides] as number;
  };
  for (let k = 0; k < rings; k++) {
    for (let i = 0; i < sides; i++) {
      const mid = ((k + 0.5) / rings) * Math.PI;
      const a = ((i + 0.5) / sides) * Math.PI * 2;
      const f: V3 = [Math.sin(mid) * Math.cos(a), -Math.cos(mid), Math.sin(mid) * Math.sin(a)];
      if (k > 0) g.tri(at(k, i), at(k, i + 1), at(k + 1, i + 1), f);
      if (k < rings - 1) g.tri(at(k, i), at(k + 1, i + 1), at(k + 1, i), f);
    }
  }
}

/** Flat crescent in the x–y plane, `thickness` thick in z: two faces plus the outer and inner rims. */
function addCrescent(g: Accum, layout: AlemLayout): void {
  const { outer, inner } = alemCrescentRings(layout);
  const h = layout.crescent.thickness / 2;
  const n = outer.length;
  const face = (z: number, nz: number): { o: number[]; i: number[] } => {
    const o: number[] = [];
    const i: number[] = [];
    for (let k = 0; k < n; k++) {
      const [ox, oy] = outer[k] as [number, number];
      const [ix, iy] = inner[k] as [number, number];
      o.push(g.vertex([ox, oy, z], [0, 0, nz]));
      i.push(g.vertex([ix, iy, z], [0, 0, nz]));
    }
    return { o, i };
  };
  const front = face(h, 1);
  const back = face(-h, -1);
  for (let k = 0; k < n - 1; k++) {
    g.tri(front.o[k] as number, front.i[k] as number, front.i[k + 1] as number, [0, 0, 1]);
    g.tri(front.o[k] as number, front.i[k + 1] as number, front.o[k + 1] as number, [0, 0, 1]);
    g.tri(back.o[k] as number, back.i[k] as number, back.i[k + 1] as number, [0, 0, -1]);
    g.tri(back.o[k] as number, back.i[k + 1] as number, back.o[k + 1] as number, [0, 0, -1]);
  }
  const c = layout.crescent;
  const rim = (ring: Array<[number, number]>, cy: number, sign: number): void => {
    const a: number[] = [];
    const b: number[] = [];
    for (let k = 0; k < n; k++) {
      const [x, y] = ring[k] as [number, number];
      const len = Math.hypot(x, y - cy) || 1;
      const nn: V3 = [(sign * x) / len, (sign * (y - cy)) / len, 0];
      a.push(g.vertex([x, y, h], nn));
      b.push(g.vertex([x, y, -h], nn));
    }
    for (let k = 0; k < n - 1; k++) {
      const mx = ((ring[k] as [number, number])[0] + (ring[k + 1] as [number, number])[0]) / 2;
      const my = ((ring[k] as [number, number])[1] + (ring[k + 1] as [number, number])[1]) / 2;
      const len = Math.hypot(mx, my - cy) || 1;
      const f: V3 = [(sign * mx) / len, (sign * (my - cy)) / len, 0];
      g.tri(a[k] as number, b[k] as number, b[k + 1] as number, f);
      g.tri(a[k] as number, b[k + 1] as number, a[k + 1] as number, f);
    }
  };
  rim(outer, c.cy, 1);
  rim(inner, c.cy + c.innerOffset, -1);
}

/**
 * One alem standing on y = 0 at the origin: rod, stacked spheres and the upward-horned crescent, rotated about y by
 * `yaw` so the crescent's face looks along the qibla.
 */
export function buildAlemMesh(layout: AlemLayout, yaw: number, rodSides: number): AlemMeshData {
  const g = new Accum();
  addRod(g, layout.rod.radius, layout.rod.length, rodSides);
  for (const s of layout.spheres) addSphere(g, s.y, s.radius, 6, 10);
  addCrescent(g, layout);
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const position = new Float32Array(g.pos.length);
  const normal = new Float32Array(g.nrm.length);
  for (let i = 0; i < g.pos.length; i += 3) {
    const x = g.pos[i] as number;
    const z = g.pos[i + 2] as number;
    position[i] = x * c + z * s;
    position[i + 1] = g.pos[i + 1] as number;
    position[i + 2] = -x * s + z * c;
    const nx = g.nrm[i] as number;
    const nz = g.nrm[i + 2] as number;
    normal[i] = nx * c + nz * s;
    normal[i + 1] = g.nrm[i + 1] as number;
    normal[i + 2] = -nx * s + nz * c;
  }
  return { position, normal, index: Uint32Array.from(g.idx) };
}

/** Copies of `template` scaled by `scale` and moved to each (x, y, z): all alems of a chunk as one mesh. */
export function mergeAlems(
  template: AlemMeshData,
  placements: ReadonlyArray<{ readonly x: number; readonly y: number; readonly z: number; readonly scale: number }>,
): AlemMeshData {
  const vc = template.position.length;
  const position = new Float32Array(vc * placements.length);
  const normal = new Float32Array(vc * placements.length);
  const index = new Uint32Array(template.index.length * placements.length);
  placements.forEach((p, n) => {
    for (let i = 0; i < vc; i += 3) {
      position[n * vc + i] = (template.position[i] as number) * p.scale + p.x;
      position[n * vc + i + 1] = (template.position[i + 1] as number) * p.scale + p.y;
      position[n * vc + i + 2] = (template.position[i + 2] as number) * p.scale + p.z;
    }
    normal.set(template.normal, n * vc);
    const base = (n * vc) / 3;
    for (let i = 0; i < template.index.length; i++) {
      index[n * template.index.length + i] = (template.index[i] as number) + base;
    }
  });
  return { position, normal, index };
}
