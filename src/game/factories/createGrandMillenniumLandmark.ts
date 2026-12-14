import type { BufferGeometry } from 'three/webgpu';
import type { GrandMillenniumSpec } from '../../content/landmarkModels';
import {
  GLASS,
  LandmarkKit,
  MATTE,
  PAINTED,
  superellipse,
  type Frame,
  type RGB,
  type Surface,
  type UV,
} from '../world/LandmarkKit';
import type { OrientedRect } from '../world/LandmarkFootprint';

/** Collider triangles (world space) for the parts a player or car can touch. */
export interface LandmarkCollider {
  readonly vertices: Float32Array;
  readonly indices: Uint32Array;
}

export interface LandmarkModel {
  readonly geometry: BufferGeometry;
  readonly collider: LandmarkCollider;
}

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const mixRGB = (a: RGB, b: RGB, t: number): RGB => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const scaleRGB = (a: RGB, k: number): RGB => [a[0] * k, a[1] * k, a[2] * k];

/** Deterministic 0–1 hash for panel tint variation. */
function hash(a: number, b: number): number {
  const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

interface Ring {
  readonly p: UV[];
  readonly n: UV[];
}

/**
 * Grand Millennium Sulaimani (ADR-028, docs/landmarks-brief.md): a 150 m, 38-storey blue-glass hotel tower on a
 * rounded (superellipse) plan fitted to its mapped footprint, tapering slightly towards the top, with a white
 * frame — a spine on each broad face and two end ribs that rise past the revolving-restaurant drum and lean in to
 * meet at the spire — on a three-storey podium with a porte-cochère.
 */
export function createGrandMillenniumLandmark(
  spec: GrandMillenniumSpec,
  rect: OrientedRect,
  groundY: number,
): LandmarkModel {
  const k = new LandmarkKit();
  const c = spec.colors;
  const seg = spec.planSegments;
  const a0 = rect.halfLong * spec.planScale;
  const b0 = rect.halfShort * spec.planScale;
  const n = spec.planExponent;
  const podiumTop = spec.podiumHeight;
  const hotelFloors = spec.floors - spec.podiumFloors - 1;
  const floorH = (spec.shaftTop - podiumTop) / hotelFloors;

  /** Plan scale at height y (slight taper towards the roof). */
  const taper = (y: number): number => {
    const t = Math.max(0, Math.min(1, (y - podiumTop) / (spec.shaftTop - podiumTop)));
    return 1 - (1 - spec.topTaper) * t ** 1.6;
  };
  const ring = (a: number, b: number, exp: number, count = seg): Ring => {
    const p: UV[] = [];
    const nn: UV[] = [];
    for (let i = 0; i < count; i++) {
      const s = superellipse(a, b, exp, i / count);
      p.push(s.p);
      nn.push(s.n);
    }
    return { p, n: nn };
  };
  const shaftRing = (y: number): Ring => ring(a0 * taper(y), b0 * taper(y), n);

  // ── Podium: three storeys, dark glazed ground floor, cream stone upper floors with glazing strips. ──
  const pa = a0 + spec.podiumGrow;
  const pb = b0 + spec.podiumGrow;
  const pr = ring(pa, pb, 4, 48);
  const podiumBands: Array<[number, number, RGB, Surface]> = [
    [-4, 0.4, scaleRGB(c.podium, 0.8), MATTE],
    [0.4, 5.2, c.podiumGlass, GLASS],
    [5.2, 6.4, c.podium, MATTE],
    [6.4, 9.2, c.podiumGlass, GLASS],
    [9.2, 10.2, c.podium, MATTE],
    [10.2, 12.9, c.podiumGlass, GLASS],
    [12.9, podiumTop, c.frame, PAINTED],
  ];
  for (const [y0, y1, col, s] of podiumBands) k.band(pr.p, pr.p, pr.n, pr.n, y0, y1, () => col, s);
  k.cap(pr.p, podiumTop, c.roof, MATTE);
  // Ground-floor piers between the lobby glazing.
  for (let i = 0; i < pr.p.length; i += 3) {
    const p = pr.p[i] as UV;
    const nn = pr.n[i] as UV;
    const yaw = Math.atan2(nn[1], nn[0]);
    k.box(p[0] + nn[0] * 0.15, p[1] + nn[1] * 0.15, 0.4, 5.2, 0.25, 0.35, yaw, c.podium, MATTE);
  }

  // Porte-cochère facing the entrance heading: a white slab on four columns, reaching out over the drive.
  const h = (spec.entranceHeading * Math.PI) / 180;
  const wx = Math.sin(h);
  const wz = -Math.cos(h);
  const cs = Math.cos(rect.angle);
  const sn = Math.sin(rect.angle);
  const du = wx * cs + wz * sn;
  const dv = -wx * sn + wz * cs;
  const tEdge = (Math.abs(du / pa) ** 4 + Math.abs(dv / pb) ** 4) ** (-1 / 4);
  const reach = 9;
  const ccU = du * (tEdge + reach / 2 - 0.5);
  const ccV = dv * (tEdge + reach / 2 - 0.5);
  const yaw = Math.atan2(dv, du);
  k.box(ccU, ccV, 5.6, 6.3, reach / 2, 8, yaw, c.frame, PAINTED);
  for (const side of [-1, 1]) {
    const ox = du * (tEdge + reach - 1.2) + -dv * side * 6.5;
    const oz = dv * (tEdge + reach - 1.2) + du * side * 6.5;
    k.cylinder(ox, oz, -1, 0.35, 5.6, 0.35, 10, c.frame, PAINTED);
  }

  // ── Shaft: hotel floors of banded glass (spandrel + vision glass), panel tint varies like reflections. ──
  for (let f = 0; f < hotelFloors; f++) {
    const y0 = podiumTop + f * floorH;
    const ySpandrel = y0 + floorH * 0.2;
    const y1 = y0 + floorH;
    const r0 = shaftRing(y0);
    const rS = shaftRing(ySpandrel);
    const r1 = shaftRing(y1);
    const hgt = (y0 - podiumTop) / (spec.shaftTop - podiumTop);
    const glass = mixRGB(c.glassLow, c.glassHigh, hgt * 0.9);
    k.band(r0.p, rS.p, r0.n, rS.n, y0, ySpandrel, () => c.spandrel, PAINTED);
    k.band(
      rS.p,
      r1.p,
      rS.n,
      r1.n,
      ySpandrel,
      y1,
      (i) => scaleRGB(glass, 0.86 + 0.28 * hash(Math.floor(i / 3), f)),
      GLASS,
    );
  }
  const roofRing = shaftRing(spec.shaftTop);
  k.band(roofRing.p, roofRing.p, roofRing.n, roofRing.n, spec.shaftTop, spec.restaurantBottom, () => c.frame, PAINTED);
  k.cap(roofRing.p, spec.restaurantBottom, c.roof, MATTE);

  // Vertical mullion fins over the curtain wall.
  const samples = 6;
  for (let i = 0; i < seg; i += spec.mullionEvery) {
    for (let j = 0; j < samples; j++) {
      const y0 = podiumTop + ((spec.shaftTop - podiumTop) * j) / samples;
      const y1 = podiumTop + ((spec.shaftTop - podiumTop) * (j + 1)) / samples;
      fin(k, shaftRing(y0), shaftRing(y1), i, y0, y1, 0.16, 0.32, c.mullion);
    }
  }

  // ── Revolving restaurant drum: white base ring, outward-leaning glass band, white fascia. ──
  const R = b0 * taper(spec.shaftTop) * spec.restaurantRadius;
  const yb = spec.restaurantBottom;
  const yt = spec.restaurantTop;
  k.cylinder(0, 0, yb, R * 0.94, yb + 1.3, R, 48, c.frame, PAINTED);
  k.cylinder(0, 0, yb + 1.3, R, yt - 1.4, R * 1.05, 48, c.restaurantGlass, { ...GLASS, emissive: 0.12 });
  k.cylinder(0, 0, yt - 1.4, R * 1.05, yt, R * 1.05, 48, c.frame, PAINTED);
  // Crown: silver cone, small glazed lantern, spire with the aviation beacon on top.
  k.cylinder(0, 0, yt, R * 1.0, spec.crownTop - 3, R * 0.42, 40, c.mullion, PAINTED);
  k.cylinder(0, 0, spec.crownTop - 3, R * 0.3, spec.crownTop, R * 0.26, 24, c.restaurantGlass, {
    ...GLASS,
    emissive: 0.25,
  });
  k.cylinder(0, 0, spec.spireBase, 1.1, spec.height - 0.6, 0.12, 12, c.frame, PAINTED);
  k.cylinder(0, 0, spec.height - 0.6, 0.22, spec.height, 0.16, 8, c.beacon, { ...MATTE, emissive: 1.5 });

  // ── White frame: four ribs (one on each narrow end, a wider spine on each broad face) climb the shaft, stand
  // off around the restaurant drum and lean in to meet at the spire — the crown cage that marks the skyline. ──
  const steps = 10;
  const arc = 16;
  const drumOut = R * 1.05;
  const frameRib = (dir: UV, half: number, width: number, depth: number): void => {
    const d = depth / 2;
    const path: UV[] = [];
    for (let i = 0; i <= steps; i++) {
      const y = lerp(podiumTop - 0.5, spec.shaftTop, i / steps);
      path.push([half * taper(y) + d - 0.2, y]);
    }
    const rTop = Math.max(half * taper(spec.shaftTop) + d - 0.2, drumOut + d + 0.6);
    path.push([rTop, yb + 0.4], [rTop, yt]);
    const ctrlY = yt + (spec.ribApex - yt) * 0.75;
    for (let i = 1; i <= arc; i++) {
      const t = i / arc;
      const r = (1 - t) ** 2 * rTop + 2 * (1 - t) * t * rTop + t * t * 0.9;
      const y = (1 - t) ** 2 * yt + 2 * (1 - t) * t * ctrlY + t * t * spec.ribApex;
      path.push([r, y]);
    }
    k.sweep(dir, path, width, depth, c.frame, PAINTED);
  };
  for (const side of [-1, 1]) {
    frameRib([side, 0], a0, spec.ribWidth, spec.ribDepth);
    frameRib([0, side], b0, spec.spineWidth, spec.ribDepth * 0.6);
  }

  const frame: Frame = { cx: rect.cx, cz: rect.cz, groundY, angle: rect.angle };
  return { geometry: k.toGeometry(frame), collider: podiumCollider(pr.p, podiumTop, frame) };
}

/** Thin vertical fin on plan point `i` of two rings (outer face + two sides). */
function fin(
  k: LandmarkKit,
  lo: Ring,
  hi: Ring,
  i: number,
  y0: number,
  y1: number,
  w: number,
  d: number,
  col: RGB,
): void {
  const corner = (r: Ring, along: number, out: number): readonly [number, number, number] => {
    const p = r.p[i] as UV;
    const nn = r.n[i] as UV;
    return [p[0] + nn[0] * out - nn[1] * along, 0, p[1] + nn[1] * out + nn[0] * along];
  };
  const at = (r: Ring, along: number, out: number, y: number): readonly [number, number, number] => {
    const q = corner(r, along, out);
    return [q[0], y, q[2]];
  };
  const nl = lo.n[i] as UV;
  const nh = hi.n[i] as UV;
  const outL = [nl[0], 0, nl[1]] as const;
  const outH = [nh[0], 0, nh[1]] as const;
  k.quad(
    at(lo, -w, d, y0),
    at(lo, w, d, y0),
    at(hi, w, d, y1),
    at(hi, -w, d, y1),
    outL,
    outL,
    outH,
    outH,
    col,
    PAINTED,
  );
  const sideL = [-nl[1], 0, nl[0]] as const;
  const sideLn = [nl[1], 0, -nl[0]] as const;
  k.quad(
    at(lo, w, 0, y0),
    at(lo, w, d, y0),
    at(hi, w, d, y1),
    at(hi, w, 0, y1),
    sideL,
    sideL,
    sideL,
    sideL,
    col,
    PAINTED,
  );
  k.quad(
    at(lo, -w, d, y0),
    at(lo, -w, 0, y0),
    at(hi, -w, 0, y1),
    at(hi, -w, d, y1),
    sideLn,
    sideLn,
    sideLn,
    sideLn,
    col,
    PAINTED,
  );
}

/** Podium walls as world-space triangles (from 4 m below ground to the podium roof). */
function podiumCollider(plan: readonly UV[], top: number, frame: Frame): LandmarkCollider {
  const c = Math.cos(frame.angle);
  const s = Math.sin(frame.angle);
  const verts: number[] = [];
  const idx: number[] = [];
  plan.forEach(([u, v], i) => {
    const x = frame.cx + u * c - v * s;
    const z = frame.cz + u * s + v * c;
    verts.push(x, frame.groundY - 4, z, x, frame.groundY + top, z);
    const j = (i + 1) % plan.length;
    idx.push(i * 2, j * 2, j * 2 + 1, i * 2, j * 2 + 1, i * 2 + 1);
  });
  return { vertices: Float32Array.from(verts), indices: Uint32Array.from(idx) };
}
