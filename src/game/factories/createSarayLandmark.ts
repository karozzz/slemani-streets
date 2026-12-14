import { ShapeUtils, Vector2 } from 'three/webgpu';
import type { SaraySpec } from '../../content/landmarkModels';
import { pointInPolygon, type OrientedRect, type XZ } from '../world/LandmarkFootprint';
import { faceNormal, LandmarkKit, MATTE, PAINTED, type RGB, type Surface, type UV } from '../world/LandmarkKit';
import type { LandmarkCollider, LandmarkModel } from './createGrandMillenniumLandmark';

/** Opening outline in wall coordinates (s along the wall, y up): rectangle with a semicircular head. */
function archOutline(s0: number, width: number, sill: number, height: number, segments = 8): UV[] {
  const r = width / 2;
  const spring = sill + height - r;
  const pts: UV[] = [
    [s0 - r, sill],
    [s0 + r, sill],
  ];
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI;
    pts.push([s0 + Math.cos(a) * r, spring + Math.sin(a) * r]);
  }
  return pts;
}

interface Wall {
  readonly a: XZ;
  readonly b: XZ;
  /** Unit normal pointing away from the solid building (into the street or the courtyard). */
  readonly n: XZ;
  readonly length: number;
}

/**
 * Wall rectangle with arched openings, a reveal around each one and a recessed back panel.
 * Local frame here is world-aligned (u = x, v = z) with the model frame's centre as origin.
 */
function archedWall(
  k: LandmarkKit,
  w: Wall,
  y0: number,
  y1: number,
  openings: readonly UV[][],
  depth: number,
  wallCol: RGB,
  revealCol: RGB,
  backCol: RGB,
  backSurface: Surface,
): void {
  const tx = (w.b[0] - w.a[0]) / w.length;
  const tz = (w.b[1] - w.a[1]) / w.length;
  const at = (s: number, y: number, off: number): [number, number, number] => [
    w.a[0] + tx * s + w.n[0] * off,
    y,
    w.a[1] + tz * s + w.n[1] * off,
  ];
  const out: [number, number, number] = [w.n[0], 0, w.n[1]];
  // Front face: the wall rectangle with the openings as holes.
  const rect: UV[] = [
    [0, y0],
    [w.length, y0],
    [w.length, y1],
    [0, y1],
  ];
  wallPolygon(k, rect, openings, (s, y) => at(s, y, 0), out, wallCol, MATTE);
  for (const o of openings) {
    // Reveals, normals pointing into the opening (towards its centre in wall space).
    const cs = o.reduce((acc, v) => acc + v[0], 0) / o.length;
    const cy = o.reduce((acc, v) => acc + v[1], 0) / o.length;
    for (let i = 0; i < o.length; i++) {
      const p = o[i] as UV;
      const q = o[(i + 1) % o.length] as UV;
      const ds = q[0] - p[0];
      const dy = q[1] - p[1];
      const l = Math.hypot(ds, dy) || 1;
      let ns = -dy / l;
      let ny = ds / l;
      if ((cs - p[0]) * ns + (cy - p[1]) * ny < 0) {
        ns = -ns;
        ny = -ny;
      }
      const nrm: [number, number, number] = [tx * ns, ny, tz * ns];
      k.quad(
        at(p[0], p[1], 0),
        at(q[0], q[1], 0),
        at(q[0], q[1], -depth),
        at(p[0], p[1], -depth),
        nrm,
        nrm,
        nrm,
        nrm,
        revealCol,
        MATTE,
      );
    }
    // Recessed back panel (dark interior, a door or the arcade's back wall).
    wallPolygon(k, o, [], (s, y) => at(s, y, -depth), out, backCol, backSurface);
  }
}

/** Planar polygon (with holes) given in wall space, mapped to world by `at`, wound to face `normal`. */
function wallPolygon(
  k: LandmarkKit,
  ring: readonly UV[],
  holes: readonly (readonly UV[])[],
  at: (s: number, y: number) => [number, number, number],
  normal: readonly [number, number, number],
  col: RGB,
  surface: Surface,
): void {
  const contour = ring.map(([s, y]) => new Vector2(s, y));
  const hs = holes.map((h) => h.map(([s, y]) => new Vector2(s, y)));
  const tris = ShapeUtils.triangulateShape(contour, hs);
  const pts = [...contour, ...hs.flat()].map((p) => at(p.x, p.y));
  const base = k.vertexCount;
  for (const q of pts) k.vertex(q[0], q[1], q[2], normal[0], normal[1], normal[2], col, surface);
  for (const tri of tris) {
    const ia = tri[0] as number;
    const ib = tri[1] as number;
    const ic = tri[2] as number;
    const f = faceNormal(
      pts[ia] as [number, number, number],
      pts[ib] as [number, number, number],
      pts[ic] as [number, number, number],
    );
    if (f[0] * normal[0] + f[1] * normal[1] + f[2] * normal[2] >= 0) k.triangle(base + ia, base + ib, base + ic);
    else k.triangle(base + ia, base + ic, base + ib);
  }
}

/** Openings along a wall: bays of `bay` metres, centred, kept clear of the corners. */
function bays(length: number, bay: number, margin: number): number[] {
  const n = Math.floor((length - 2 * margin) / bay);
  if (n < 1) return [];
  const start = (length - n * bay) / 2 + bay / 2;
  return Array.from({ length: n }, (_, i) => start + i * bay);
}

function walls(ring: readonly XZ[], cx: number, cz: number, solid: (x: number, z: number) => boolean): Wall[] {
  const out: Wall[] = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i] as XZ;
    const b = ring[(i + 1) % ring.length] as XZ;
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (length < 0.2) continue;
    let n: XZ = [-(b[1] - a[1]) / length, (b[0] - a[0]) / length];
    const mx = (a[0] + b[0]) / 2 + n[0] * 0.3;
    const mz = (a[1] + b[1]) / 2 + n[1] * 0.3;
    if (solid(mx + cx, mz + cz)) n = [-n[0], -n[1]];
    out.push({ a, b, n, length });
  }
  return out;
}

/**
 * The Saray (Sara building) on Sara Square: two plastered storeys around courtyards, a deep arcade of round arches
 * facing the square, arched doors and windows, a string course between the floors and a parapet (FACT: two floors,
 * 43 rooms, arches, courtyard; colours and rhythm are guesses — docs/landmarks-brief.md).
 */
export function createSarayLandmark(
  spec: SaraySpec,
  footprint: readonly XZ[],
  holes: ReadonlyArray<readonly XZ[]>,
  rect: OrientedRect,
  groundY: number,
): LandmarkModel {
  const k = new LandmarkKit();
  const c = spec.colors;
  // Work in a world-aligned frame centred on the footprint (angle 0) so walls keep their real directions.
  const cx = rect.cx;
  const cz = rect.cz;
  const local = (r: readonly XZ[]): XZ[] => r.map(([x, z]) => [x - cx, z - cz]);
  const outer = local(footprint);
  const courts = holes.map(local);
  const solid = (x: number, z: number): boolean =>
    pointInPolygon(x, z, footprint) && !holes.some((h) => pointInPolygon(x, z, h));
  const top = spec.floors * spec.floorHeight;
  const sq = (spec.arcadeHeading * Math.PI) / 180;
  const toSquare: XZ = [Math.sin(sq), -Math.cos(sq)];

  const build = (w: Wall, courtyard: boolean): void => {
    const facesSquare =
      !courtyard && w.length >= spec.arcadeMinLength && w.n[0] * toSquare[0] + w.n[1] * toSquare[1] > 0.8;
    const centres = bays(w.length, spec.bayWidth, 1.2);
    // Ground floor: deep arcade on the square side and around the courtyards, arched doors elsewhere.
    const arcade = facesSquare || courtyard;
    const groundOpenings = centres.map((s, i) =>
      arcade
        ? archOutline(s, spec.arcadeWidth, 0.05, spec.arcadeHeight)
        : i % 2 === 0
          ? archOutline(s, spec.doorWidth, 0.05, spec.doorHeight)
          : archOutline(s, spec.windowWidth, 1.1, spec.windowHeight),
    );
    archedWall(
      k,
      w,
      -2.5,
      spec.floorHeight,
      groundOpenings,
      arcade ? spec.arcadeDepth : 0.5,
      c.wall,
      c.reveal,
      arcade ? c.arcadeBack : c.door,
      arcade ? MATTE : PAINTED,
    );
    const upperOpenings = centres.map((s) =>
      archOutline(s, spec.windowWidth, spec.floorHeight + 0.9, spec.windowHeight),
    );
    archedWall(k, w, spec.floorHeight, top, upperOpenings, 0.35, c.wall, c.reveal, c.window, PAINTED);
    // String course between the floors and a parapet with coping.
    const ring = (off: number): [XZ, XZ] => [
      [w.a[0] + w.n[0] * off, w.a[1] + w.n[1] * off],
      [w.b[0] + w.n[0] * off, w.b[1] + w.n[1] * off],
    ];
    const [a1, b1] = ring(0.18);
    const [a0, b0] = ring(0);
    const nOut: [number, number, number] = [w.n[0], 0, w.n[1]];
    const band = (y0: number, y1: number, col: RGB, off: [XZ, XZ]): void => {
      const [p, q] = off;
      k.quad(
        [p[0], y0, p[1]],
        [q[0], y0, q[1]],
        [q[0], y1, q[1]],
        [p[0], y1, p[1]],
        nOut,
        nOut,
        nOut,
        nOut,
        col,
        MATTE,
      );
    };
    band(spec.floorHeight - 0.15, spec.floorHeight + 0.2, c.trim, [a1, b1]);
    k.flatQuad(
      [a0[0], spec.floorHeight + 0.2, a0[1]],
      [b0[0], spec.floorHeight + 0.2, b0[1]],
      [b1[0], spec.floorHeight + 0.2, b1[1]],
      [a1[0], spec.floorHeight + 0.2, a1[1]],
      c.trim,
      MATTE,
    );
    band(top, top + spec.parapet, c.wall, [a0, b0]);
    band(top + spec.parapet - 0.12, top + spec.parapet + 0.08, c.trim, [a1, b1]);
    // Brick dentils under the coping: small blocks every 0.6 m.
    for (let s = 0.4; s < w.length - 0.3; s += 0.6) {
      const tx = (w.b[0] - w.a[0]) / w.length;
      const tz = (w.b[1] - w.a[1]) / w.length;
      const px = w.a[0] + tx * s + w.n[0] * 0.08;
      const pz = w.a[1] + tz * s + w.n[1] * 0.08;
      k.box(px, pz, top + 0.05, top + 0.3, 0.16, 0.1, Math.atan2(tz, tx), c.trim, MATTE);
    }
  };
  for (const w of walls(outer, cx, cz, solid)) build(w, false);
  for (const h of courts) for (const w of walls(h, cx, cz, solid)) build(w, true);

  // Roof slab with courtyard openings, parapet inner face, courtyard paving.
  k.cap(outer, top + 0.02, c.roof, MATTE, true, courts);
  for (const h of courts) k.cap(h, 0.03, c.paving, MATTE, true);

  const frame = { cx, cz, groundY, angle: 0 };
  return { geometry: k.toGeometry(frame), collider: outlineCollider([outer, ...courts], frame) };
}

/** Wall triangles (world space) on every outline, from below ground to the first floor. */
export function outlineCollider(
  rings: ReadonlyArray<readonly XZ[]>,
  frame: { cx: number; cz: number; groundY: number },
): LandmarkCollider {
  const verts: number[] = [];
  const idx: number[] = [];
  for (const ring of rings) {
    const base = verts.length / 3;
    ring.forEach(([u, v], i) => {
      verts.push(frame.cx + u, frame.groundY - 3, frame.cz + v, frame.cx + u, frame.groundY + 4.5, frame.cz + v);
      const j = (i + 1) % ring.length;
      idx.push(base + i * 2, base + j * 2, base + j * 2 + 1, base + i * 2, base + j * 2 + 1, base + i * 2 + 1);
    });
  }
  return { vertices: Float32Array.from(verts), indices: Uint32Array.from(idx) };
}
